const TELEGRAM_USERNAME = /^[A-Za-z0-9_]{5,32}$/;

export function normalizeTelegramUrl(value) {
  const input = String(value ?? "").trim();
  let username = input;
  if (/^https:\/\//i.test(input)) {
    let url;
    try { url = new URL(input); } catch { throw new Error("رابط Telegram غير صحيح."); }
    if (!['t.me', 'telegram.me', 'www.t.me'].includes(url.hostname) ||
        url.protocol !== 'https:' || url.port || url.username || url.password ||
        url.search || url.hash) throw new Error("اكتب رابط Telegram صحيحًا أو @اسم_المستخدم.");
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 1) throw new Error("رابط Telegram لازم يحتوي على اسم مستخدم واحد.");
    username = parts[0];
  }
  username = username.replace(/^@/, '');
  if (!TELEGRAM_USERNAME.test(username)) {
    throw new Error("اسم مستخدم Telegram يجب أن يكون 5–32 حرفًا إنجليزيًا أو رقمًا أو شرطة سفلية.");
  }
  return `https://t.me/${username}`;
}

export function whatsappLink(number, fallback = '') {
  const clean = String(number || fallback).replace(/\D/g, '');
  if (!/^01[0125][0-9]{8}$/.test(clean)) return null;
  return `https://wa.me/2${clean}`;
}
