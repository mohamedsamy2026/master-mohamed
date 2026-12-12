export const MAX_TELEGRAM_IMAGE_BYTES = 500000;
export const TELEGRAM_SELECTION_TTL_MS = 30 * 60 * 1000;

export function isAuthorizedTelegramActor(actorId, messageChatId, adminId, adminChatId) {
  return Boolean(adminId && adminChatId) &&
    String(actorId ?? '') === String(adminId) &&
    String(messageChatId ?? '') === String(adminChatId);
}

export function resolveTelegramStudent({ replyToId, replyMapping, selected, authorizedChatId, now = Date.now() }) {
  // A Reply must target a bot notification mapped to the correct conversation;
  // never fall back to a previously selected student when Reply is unmapped.
  if (replyToId != null) {
    return replyMapping && String(replyMapping.chatId) === String(authorizedChatId)
      ? String(replyMapping.uid || '') || null
      : null;
  }
  if (!selected || typeof selected.uid !== 'string') return null;
  const chosenAt = Date.parse(String(selected.updatedAt || ''));
  return Number.isFinite(chosenAt) && chosenAt <= now && now - chosenAt < TELEGRAM_SELECTION_TTL_MS
    ? selected.uid
    : null;
}

export function selectTelegramImage(message) {
  if (Array.isArray(message?.photo) && message.photo.length) {
    const candidates = message.photo.filter((size) =>
      typeof size?.file_id === 'string' &&
      Number.isFinite(size.file_size) && size.file_size > 0 &&
      size.file_size <= MAX_TELEGRAM_IMAGE_BYTES
    );
    if (candidates.length) {
      const chosen = candidates.reduce((largest, item) => item.file_size > largest.file_size ? item : largest);
      return { fileId: chosen.file_id, extension: 'jpg', mime: 'image/jpeg' };
    }
    return { error: 'الصورة كبيرة جدًا. أرسل صورة أصغر من 500 كيلوبايت.' };
  }
  if (message?.document) {
    const item = message.document;
    const allowed = {
      'image/jpeg': { extension: 'jpg', mime: 'image/jpeg' },
      'image/webp': { extension: 'webp', mime: 'image/webp' },
    };
    const format = allowed[item.mime_type];
    if (!format) return { error: 'الملفات المدعومة: صورة JPG أو WebP فقط. يمكنك إرسال الصورة كصورة عادية.' };
    if (!Number.isFinite(item.file_size) || item.file_size <= 0 || item.file_size > MAX_TELEGRAM_IMAGE_BYTES) {
      return { error: 'الصورة كبيرة جدًا. الحد الأقصى 500 كيلوبايت.' };
    }
    if (typeof item.file_id !== 'string') return { error: 'تعذّر قراءة ملف الصورة.' };
    return { fileId: item.file_id, ...format };
  }
  return null;
}

export function validTelegramImageBytes(bytes, mime) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_TELEGRAM_IMAGE_BYTES) return false;
  if (mime === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/webp') {
    return bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  }
  return false;
}

export async function deterministicTelegramMessageId(updateId) {
  if (!Number.isSafeInteger(updateId) || updateId < 0) throw new Error('Invalid Telegram update identifier');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`alghazi-telegram-update:${updateId}`)));
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((part) => part.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
