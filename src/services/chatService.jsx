import { isBackendConfigured, requireSupabase } from '../lib/supabaseClient';
import { runAdminBulkCleanup } from './adminBulkCleanup';
import { chatImageCacheVersion, clearChatImageCache, loadChatImage, peekChatImage, rememberChatImage } from '../lib/chatImageCache';

const messageTimeFormatter = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' });

async function api(action, payload = {}, signal = AbortSignal.timeout(25_000)) {
  const { data, error } = await requireSupabase().functions.invoke('chat-api', {
    body: { action, ...payload },
    signal,
  });
  if (error) {
    let detail;
    try { detail = await error.context?.json?.(); } catch { /* Supabase may not return JSON. */ }
    throw Object.assign(new Error(detail?.error || 'تعذّر الاتصال بخدمة المحادثات. حاول مرة أخرى.'),
      { status: error.context?.status });
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function mapMessage(message) {
  let createdAt = '';
  if (message.createdAt) {
    const date = new Date(message.createdAt);
    if (!Number.isNaN(date.getTime())) {
      createdAt = messageTimeFormatter.format(date);
    }
  }
  return { ...message, sortAt: message.createdAt, createdAt };
}

// The message list is returned without awaiting all the image payloads.
// Individual images are fetched when their message enters the viewport.
function imageKey({ id, revision }) {
  return revision ? `${id}:${revision}` : id;
}

export function getChatImage(messageId, revision) {
  return loadChatImage(imageKey({ id: messageId, revision }), async () => {
    const { imageUrl } = await api('image', { messageId });
    return imageUrl;
  });
}

export async function getMessages(cursor, signal, { changes = false, summary = false } = {}) {
  if (!isBackendConfigured) throw new Error('خدمة المحادثات غير مهيأة.');
  const page = await api('list', cursor == null ? {} : { cursor, ...(changes ? { changes, summary } : {}) }, signal);
  if (!Number.isSafeInteger(page?.cursor) || page.cursor < 0 || !Array.isArray(page.messages) || typeof page.reset !== 'boolean') {
    throw new Error('تعذّر مزامنة المحادثة.');
  }
  if ((page.reset && cursor != null) || page.resetAt) clearChatImageCache();
  if (summary) return page;
  return { ...page, messages: page.messages.map((item) => mapMessage({
    ...item,
    imageUrl: item.hasImage ? peekChatImage(imageKey(item)) : null,
  })) };
}

function fileToBase64(file) {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
  });
}

export async function prepareMessage({ type = 'text', text = '', file, id }) {
  const safeText = String(text).trim();
  const textLimit = type === 'image' ? 900 : 4000;
  if (safeText.length > textLimit || (type === 'text' && !safeText)) {
    throw new Error(`اكتب نصًا لا يتجاوز ${textLimit} حرف.`);
  }
  if (!isBackendConfigured) throw new Error('خدمة المحادثات غير مهيأة.');
  let image;
  if (type === 'image') {
    if (!file || !file.type.startsWith('image/')) throw new Error('اختر صورة صحيحة.');
    if (file.size > 10 * 1024 * 1024) throw new Error('الصورة الأصلية كبيرة جدًا (الحد 10 ميجابايت).');
    const { default: imageCompression } = await import('browser-image-compression');
    const optimized = await imageCompression(file, {
      maxSizeMB: 0.3,
      maxWidthOrHeight: 1200,
      fileType: 'image/webp',
      useWebWorker: true,
    });
    if (optimized.size > 500000) throw new Error('تعذّر ضغط الصورة إلى الحجم المسموح. اختر صورة أصغر.');
    image = await fileToBase64(optimized);
  }
  return {
    clientMessageId: id,
    type,
    text: safeText,
    ...(image ? { image } : {}),
  };
}

export async function sendMessage(payload) {
  const cacheVersion = chatImageCacheVersion();
  const result = await api('send', payload);
  if (!result?.message?.id) throw new Error('تعذّر تأكيد حفظ الرسالة.');
  if (result.message?.imageUrl) rememberChatImage(imageKey(result.message), result.message.imageUrl, cacheVersion);
  return {
    ...mapMessage(result.message),
    telegramDelivered: result.telegramDelivered === true,
    telegramQueued: result.telegramQueued === true,
    alreadySaved: result.alreadySaved === true,
  };

}

export async function deleteAllMessages(onProgress) {
  if (isBackendConfigured) {
    const result = await runAdminBulkCleanup('chat', onProgress,
      jobId => api('deleteAll', { jobId }, AbortSignal.timeout(90_000)));
    clearChatImageCache();
    return { deletedMessages: result.removed, warnings: result.warnings };
  }
  throw new Error('خدمة المحادثات غير مهيأة.');
}

export async function getChatMessageCount() {
  if (isBackendConfigured) return (await api('count')).count;
  throw new Error('خدمة المحادثات غير مهيأة.');
}
