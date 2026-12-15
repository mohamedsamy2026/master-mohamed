import { camelize } from "./case.js";

// The generic snake_case mapper yields `supportWhatsapp`, while the UI and
// settings verification use the canonical `supportWhatsApp` (capital APP).
// Normalize all payment-method reads and write responses in one place.
export function normalizePaymentMethod(row) {
  if (!row) return null;
  const mapped = camelize(row);
  return {
    ...mapped,
    supportWhatsApp: mapped.supportWhatsApp ?? mapped.supportWhatsapp ?? "",
  };
}
