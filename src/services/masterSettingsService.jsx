import {changePassword} from "./authService";
import { normalizeTelegramUrl } from "../utils/contactLinks";
import { invalidateQueryPrefixes } from "../lib/queryCache";
import { requestMasterEmailChange } from "./masterProfileService";
import { getMasterProfile, updateMasterProfile } from "./masterProfileService";
import { getAllPaymentMethods, updatePaymentMethod } from "./paymentMethodService";
import { deleteAllMessages, getChatMessageCount } from "./chatService";

function requireText(value, message) {
  const text = String(value ?? "").trim();

  if (!text) throw new Error(message);

  return text;
}

function requirePhone(value, message) {
  const text = String(value ?? "").replace(/\s+/g, "");

  if (!/^01[0125][0-9]{8}$/.test(text)) throw new Error(message);

  return text;
}

export async function getMasterSettings() {
  // Keep profile/payment editing interactive even if the monitoring Edge Function
  // is slow or unavailable. Its metrics load independently in MasterSettings.
  const [profile, paymentMethods] = await Promise.all([
    getMasterProfile(),
    getAllPaymentMethods(),
  ]);
  return { profile, paymentMethods };
}

export async function saveMasterProfile(form) {
  const name = requireText(form.name, "اسم المستر مطلوب.");
  const email = requireText(form.email, "البريد الإلكتروني مطلوب.");
  const telegramUrl = normalizeTelegramUrl(form.telegramUrl);

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("البريد الإلكتروني غير صحيح.");

  const saved = await updateMasterProfile({
    name,
    phone: requirePhone(form.phone, "رقم الهاتف غير صحيح (مثال: 01012345678)."),
    telegramUrl,
  });
  // Don't start a separate email update when saving unrelated account settings.
  if (typeof window !== "undefined") {
    invalidateQueryPrefixes("public:contacts");
    window.dispatchEvent(new CustomEvent("alghazi:contact-updated", { detail: { telegramUrl: saved.telegramUrl } }));
  }
  return { ok: true };
}

export async function changeMasterEmail({ newEmail }) {
  const email = requireText(newEmail, "اكتب البريد الجديد.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("البريد الإلكتروني غير صحيح.");
  return requestMasterEmailChange(email);
}

// يتحقق من المدخلات ثم ينفذ تغيير كلمة المرور عبر Supabase Auth.
export async function changeMasterPassword({ currentPassword, newPassword, confirmPassword }) {
  requireText(currentPassword, "اكتب كلمة المرور الحالية.");

  if (String(newPassword ?? "").length < 8)
    throw new Error("كلمة المرور الجديدة لازم تكون 8 أحرف على الأقل.");
  if (newPassword !== confirmPassword)
    throw new Error("كلمة المرور الجديدة وتأكيدها غير متطابقين.");

  return changePassword(currentPassword,newPassword);
}

export async function saveMasterPaymentMethod(paymentMethodId, form) {
  const accountNumber = requirePhone(
    form.accountNumber,
    "رقم الحساب غير صحيح (مثال: 01012345678).",
  );
  const supportWhatsApp = requirePhone(form.supportWhatsApp, "رقم واتساب الدعم غير صحيح.");

  const saved = await updatePaymentMethod(paymentMethodId, {
    accountNumber,
    supportWhatsApp,
    isActive: Boolean(form.isActive),
  });
  if (saved.supportWhatsApp !== supportWhatsApp) {
    throw new Error("لم يؤكد الخادم حفظ واتساب الدعم. أعد تحميل الإعدادات وتحقق من الرقم.");
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("alghazi:contact-updated", { detail: { supportWhatsApp } }));
  }
  return { ok: true };
}

export async function getMasterChatSummary() {
  return { messagesCount: await getChatMessageCount() };
}

export async function deleteAllMasterChatMessages() {
  return { deletedMessages: await deleteAllMessages() };
}
