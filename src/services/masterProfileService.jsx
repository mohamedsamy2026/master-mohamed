import { isBackendConfigured, requireSupabase, unwrap } from "../lib/supabaseClient";
import { camelize } from "../mappers/case";
import masterProfile from "../data/masterProfile";

export async function getMasterProfile() {
  if (!isBackendConfigured) return { ...masterProfile };
  const db = requireSupabase();
  const { data: { user }, error } = await db.auth.getUser();
  if (error) throw error;
  if (!user) throw new Error("سجل الدخول أولاً.");
  const row = await unwrap(db.from("profiles").select("*").eq("id", user.id).single());
  const settings = await unwrap(db.from("app_settings").select("value").eq("key", "telegram_url"));
  return { ...camelize(row), email: user.email || row.email || "", telegramUrl: settings[0]?.value || "" };
}

export async function updateMasterProfile(patch) {
  if (!isBackendConfigured) {
    Object.assign(masterProfile, patch);
    return { ...masterProfile };
  }
  const db = requireSupabase();
  const { data: { user }, error } = await db.auth.getUser();
  if (error) throw error;
  if (!user) throw new Error("سجل الدخول أولاً.");
  const changes = Object.fromEntries(Object.entries(patch)
    .filter(([key]) => key === "name" || key === "phone"));
  const row = await unwrap(db.from("profiles").update(changes).eq("id", user.id).select().single());
  if (patch.telegramUrl !== undefined) {
    // A Telegram change is a separate public setting, not a change to auth identity.
    await unwrap(db.from("app_settings").upsert({ key: "telegram_url", value: patch.telegramUrl }));
  }
  return { ...camelize(row), email: user.email, telegramUrl: patch.telegramUrl };
}

export async function requestMasterEmailChange(email) {
  if (!isBackendConfigured) throw new Error("تغيير البريد متاح عند الاتصال بالخادم فقط.");
  const db = requireSupabase();
  const { data: { user }, error } = await db.auth.getUser();
  if (error) throw error;
  if (!user) throw new Error("سجّل الدخول أولًا.");
  if (email.trim().toLowerCase() === String(user.email).toLowerCase()) {
    throw new Error("البريد الجديد هو نفس البريد الحالي.");
  }
  const response = await db.auth.updateUser({ email: email.trim() });
  if (response.error) throw response.error;
  // Supabase may require confirmation on BOTH addresses. Do not immediately
  // mutate profiles.email or claim the email is already switched.
  return { confirmationPending: true };
}
