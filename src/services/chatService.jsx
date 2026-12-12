import { isBackendConfigured, requireSupabase } from '../lib/supabaseClient';
import imageCompression from 'browser-image-compression';
const imageCache = new Map();
const pendingImages = new Map();

async function api(action, payload = {}) {
  const { data, error } = await requireSupabase().functions.invoke('chat-api', {
    body: { action, ...payload },
  });
  if (error) {
    let detail;
    try { detail = await error.context?.json?.(); } catch { /* Supabase may not return JSON. */ }
    throw new Error(detail?.error || 'تعذّر الاتصال بخدمة المحادثات. حاول مرة أخرى.');
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function mapMessage(message) {
  let createdAt = '';
  if (message.createdAt) {
    const date = new Date(message.createdAt);
    if (!Number.isNaN(date.getTime())) {
      createdAt = new Intl.DateTimeFormat('ar-EG', {
        hour: 'numeric', minute: '2-digit',
      }).format(date);
    }
  }
  return { ...message, createdAt };
}

async function loadImage(id) {
  if (imageCache.has(id)) return imageCache.get(id);
  if (pendingImages.has(id)) return pendingImages.get(id);
  const pending = api('image', { messageId: id })
    .then(({ imageUrl }) => {
      if (typeof imageUrl === 'string' && imageUrl.startsWith('data:image/')) {
        imageCache.set(id, imageUrl);
        if (imageCache.size > 60) imageCache.delete(imageCache.keys().next().value);
        return imageUrl;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => pendingImages.delete(id));
  pendingImages.set(id, pending);
  return pending;
}

export async function getMessages() {
  if (!isBackendConfigured) throw new Error('خدمة المحادثات غير مهيأة.');
  const { messages = [] } = await api('list');
  const images = messages.filter((item) => item.hasImage);
  for (let i = 0; i < images.length; i += 4) {
    await Promise.all(images.slice(i, i + 4).map((item) => loadImage(item.id)));
  }
  return messages.map((item) => mapMessage({
    ...item,
    imageUrl: item.hasImage ? imageCache.get(item.id) || null : null,
  }));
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

export async function sendMessage({ senderRole, type = 'text', text = '', file }) {
  const safeText = String(text).trim();
  if (safeText.length > 4000 || (type === 'text' && !safeText)) {
    throw new Error('اكتب رسالة لا تتجاوز 4000 حرف.');
  }
  if (senderRole !== 'student') throw new Error('إرسال الطلاب فقط من هذه الواجهة.');

  if (!isBackendConfigured) throw new Error('خدمة المحادثات غير مهيأة.');
  let image;
  if (type === 'image') {
    if (!file || !file.type.startsWith('image/')) throw new Error('اختر صورة صحيحة.');
    if (file.size > 10 * 1024 * 1024) throw new Error('الصورة الأصلية كبيرة جدًا (الحد 10 ميجابايت).');
    const optimized = await imageCompression(file, {
      maxSizeMB: 0.3,
      maxWidthOrHeight: 1200,
      fileType: 'image/webp',
      useWebWorker: true,
    });
    if (optimized.size > 500000) throw new Error('تعذّر ضغط الصورة إلى الحجم المسموح. اختر صورة أصغر.');
    image = await fileToBase64(optimized);
  }
  const result = await api('send', {
    clientMessageId: crypto.randomUUID(),
    type,
    text: safeText,
    ...(image ? { image } : {}),
  });
  if (result.message?.imageUrl) imageCache.set(result.message.id, result.message.imageUrl);
  return {
    ...mapMessage(result.message),
    telegramDelivered: result.telegramDelivered === true,
    telegramQueued: result.telegramQueued === true,
    alreadySaved: result.alreadySaved === true,
  };

}

export async function deleteAllMessages() {
  if (isBackendConfigured) {
    const result = await api('deleteAll');
    imageCache.clear();
    return result.deletedMessages;
  }
  throw new Error('خدمة المحادثات غير مهيأة.');
}

export async function getChatMessageCount() {
  if (isBackendConfigured) return (await api('count')).count;
  throw new Error('خدمة المحادثات غير مهيأة.');
}
