import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import paymentMethods from "../data/paymentMethods";

export async function getActivePaymentMethods() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("payment_methods").select("*").eq("is_active",true))).map(r=>({...camelize(r),accountNumber:r.account_number,supportWhatsApp:r.support_whatsapp}));}

  return paymentMethods.filter((paymentMethod) => paymentMethod.isActive);
}

export async function getPaymentMethodById(paymentMethodId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("payment_methods").select("*").eq("id",paymentMethodId).eq("is_active",true));return rows[0]?{...camelize(rows[0]),accountNumber:rows[0].account_number,supportWhatsApp:rows[0].support_whatsapp}:null;}

  return (
    paymentMethods.find(
      (paymentMethod) =>
        String(paymentMethod.id) === String(paymentMethodId) && paymentMethod.isActive,
    ) ?? null
  );
}

// خدمات لوحة المستر
export async function getAllPaymentMethods() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("payment_methods").select("*"))).map(camelize);}

  return paymentMethods.map((paymentMethod) => ({ ...paymentMethod }));
}

export async function updatePaymentMethod(paymentMethodId, patch) {
  if(isBackendConfigured){const allowed={accountNumber:"account_number",supportWhatsApp:"support_whatsapp",isActive:"is_active"};const changes=Object.fromEntries(Object.entries(patch).filter(([k])=>allowed[k]).map(([k,v])=>[allowed[k],v]));return camelize(await unwrap(requireSupabase().from("payment_methods").update(changes).eq("id",paymentMethodId).select().single()));}

  const paymentMethod = paymentMethods.find((item) => String(item.id) === String(paymentMethodId));

  if (!paymentMethod) throw new Error("طريقة الدفع غير موجودة.");

  Object.assign(paymentMethod, patch);

  return { ...paymentMethod };
}
