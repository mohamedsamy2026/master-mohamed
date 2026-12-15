import { invalidateQueryPrefixes } from "../lib/queryCache";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import { normalizePaymentMethod } from "../mappers/paymentMethod.js";
import paymentMethods from "../data/paymentMethods";

export async function getActivePaymentMethods() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("payment_methods").select("*").eq("is_active",true))).map(normalizePaymentMethod);}

  return paymentMethods.filter((paymentMethod) => paymentMethod.isActive).map(normalizePaymentMethod);
}

export async function getPaymentMethodById(paymentMethodId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("payment_methods").select("*").eq("id",paymentMethodId).eq("is_active",true));return rows[0] ? normalizePaymentMethod(rows[0]) : null;}

  return (
    paymentMethods.find(
      (paymentMethod) =>
        String(paymentMethod.id) === String(paymentMethodId) && paymentMethod.isActive,
    ) ?? null
  );
}

// Administrative historical views must include methods that are now inactive.
export async function getAnyPaymentMethodById(paymentMethodId) {
  if (!paymentMethodId) return null;
  if (isBackendConfigured) {
    const row = await unwrap(requireSupabase().from("payment_methods").select("*").eq("id",paymentMethodId).maybeSingle());
    return row ? normalizePaymentMethod(row) : null;
  }
  return paymentMethods.find((method) => String(method.id) === String(paymentMethodId)) ?? null;
}

// خدمات لوحة المستر
export async function getAllPaymentMethods() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("payment_methods").select("*"))).map(normalizePaymentMethod);}

  return paymentMethods.map(normalizePaymentMethod);
}

export async function updatePaymentMethod(paymentMethodId, patch) {
  let saved;
  if (isBackendConfigured) {
    const allowed = { accountNumber: "account_number", supportWhatsApp: "support_whatsapp", isActive: "is_active" };
    const changes = Object.fromEntries(Object.entries(patch)
      .filter(([key]) => allowed[key])
      .map(([key, value]) => [allowed[key], value]));
    saved = normalizePaymentMethod(await unwrap(requireSupabase().from("payment_methods")
      .update(changes).eq("id", paymentMethodId).select().single()));
  } else {
    const paymentMethod = paymentMethods.find((item) => String(item.id) === String(paymentMethodId));
    if (!paymentMethod) throw new Error("طريقة الدفع غير موجودة.");
    Object.assign(paymentMethod, patch);
    saved = normalizePaymentMethod(paymentMethod);
  }
  invalidateQueryPrefixes(["master:dashboard:", "master:list:", "public:contacts"]);
  return saved;
}
