import { adminClient } from '../_shared/auth.ts';
import { browserHandler, corsResponse, preflight } from '../_shared/cors.ts';
import {
  createDoc,
  delDoc,
  getDoc,
  putDoc,
  listDocs,
  recentMessages,
  clearChat,
  countChatMessages,
  uploadBytes,
  readBytes,
  decodeBase64,
  encodeBase64,
  safeUid,
} from '../_shared/firebase.ts';
import { cleanupStudentTelegram } from '../_shared/telegram.ts';
import { deliverOne, enqueueChat, readySavedChat } from '../_shared/chatDelivery.ts';
import { readLimitedJsonObject, RequestBodyError } from '../_shared/limitedJson.mjs';
import { edgeGate, logFailure } from '../_shared/edgeSafety.mjs';
import { probeMessage, validCursor } from '../_shared/chatSync.mjs';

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
    revision: message.sequence,
    hasImage: Boolean(message.storagePath),
  };
}

Deno.serve(browserHandler(async (req) => {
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
    let input: Record<string, unknown>;
    try {
      input = await readLimitedJsonObject(req, MAX_BODY);
    } catch (error) {
      const status = error instanceof RequestBodyError ? error.status : 400;
      return corsResponse({ error: status === 413 ? 'الصورة أو الرسالة كبيرة جدًا.'
        : status === 408 ? 'انتهت مهلة استلام الطلب.' : 'بيانات الطلب غير صحيحة.' }, status);
    }

    const action = String(input.action || '');
    const operation = ['list', 'image', 'send'].includes(action) ? `chat-${action}`
      : ['count', 'deleteAll'].includes(action) ? 'chat-admin' : null;
    if (!operation) return corsResponse({ error: 'عملية غير معروفة.' }, 400);
    const gate = await edgeGate(db, uid, operation);
    if (gate.status !== 200) {
      return corsResponse({ error: gate.status === 429 ? 'طلبات كثيرة. انتظر قليلًا وأعد المحاولة.'
        : 'ليست لديك صلاحية لاستخدام هذه العملية.' }, gate.status);
    }

    if (action === 'list') {
      const cursor = input.cursor;
      if (cursor != null && !validCursor(cursor)) return corsResponse({ error: 'مؤشر المحادثة غير صالح.' }, 400);
      const changes = cursor != null && input.changes === true;
      const summary = changes && input.summary === true;
      const page = await recentMessages(uid, cursor as Parameters<typeof recentMessages>[1], summary, changes);
      return corsResponse({ ...page, messages: page.messages.map(summary
        ? item => ({ id: item.id, senderRole: item.senderRole, revision: item.sequence }) : publicMessage) });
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
      async function respondToSaved(saved: Record<string, unknown>, bytes?: Uint8Array | null) {
        let phase;
        try {
          phase = await readySavedChat(db,uid,id);
          if (!phase) {
            await enqueueChat(db, uid, id);
            phase = await readySavedChat(db,uid,id);
          }
        } catch (error) {
          logFailure('chat_enqueue', error);
          // The browser retries the same already saved message identifier.
          return corsResponse({ error: 'حُفظت الرسالة، وتعذر جدولة الإشعار. أعد المحاولة لنفس الرسالة.' }, 503);
        }
        const result = { message: { ...publicMessage(saved), imageUrl: bytes ? `data:image/webp;base64,${input.image}` : null } };
        if (phase==='delivered') return corsResponse({ ...result, telegramDelivered:true, alreadySaved:true });
        if (phase==='failed'||phase==='uncertain') return corsResponse({ ...result, telegramDelivered:false });
        const task = deliverOne(db, uid, id, bytes ?? undefined).catch(error => {
          logFailure('chat_delivery', error);
          return 'retry';
        });
        const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil: (task: Promise<unknown>) => void } }).EdgeRuntime;
        if (runtime) {
          runtime.waitUntil(task);
          return corsResponse({ ...result, telegramQueued: true });
        }
        const outcome = await task;
        return corsResponse({ ...result, telegramDelivered: outcome === 'delivered', telegramQueued: outcome === 'retry' });
      }

      // A retry of a successfully saved message must not create another copy.
      const existing = await getDoc(messagePath);
      if (existing) return respondToSaved(existing);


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
      // Persist delivery intent first, so a crash after the Firestore commit
      // cannot strand the notification. The worker verifies the message exists.
      await enqueueChat(db,uid,id,true);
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
        const probe = await probeMessage(() => getDoc(messagePath));
        if (probe.state !== 'saved') throw error;
        created = probe.saved;
      }
      if (!created) {
        const saved = await getDoc(messagePath);
        if (!saved) return corsResponse({ error: 'تعذّر تأكيد حفظ الرسالة. حاول مرة أخرى.' }, 503);
        return respondToSaved(saved);
      }

      return respondToSaved(created, bytes);
    }

    if (action === 'count') {
      let total = 0;
      let pageToken = '';
      do {
        const page = await listDocs('chats', 100, pageToken);
        for (let index=0; index<page.items.length;index+=5) {
          const counts=await Promise.all(page.items.slice(index,index+5).map(chat=>countChatMessages(chat.id)));
          total += counts.reduce((sum,count)=>sum+count,0);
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
        const jobs=await db.from('chat_delivery_queue').delete().in('student_id',page.items.map(chat=>chat.id));
        if (jobs.error) throw jobs.error;
        if (!page.nextPageToken) break;
      }
      for (const collection of ['telegram_map', 'telegram_selected', 'telegram_pending']) {
        for (;;) {
          const page = await listDocs(collection, 100);
          if (!page.items.length) break;
          for (const item of page.items) await delDoc(`${collection}/${item.id}`);
          if (!page.nextPageToken) break;
        }
      }
      return corsResponse({ deletedMessages });
    }

    return corsResponse({ error: 'عملية غير معروفة.' }, 400);
  } catch (error) {
    logFailure('chat_api', error);
    return corsResponse({ error: 'تعذّر تنفيذ العملية. تأكد من إعداد Firebase وحاول مجددًا.' }, 500);
  }
}));
