// Egyptian mobile wallet number, stored as text to preserve its leading zero.
export function normalizePaymentSenderPhone(value) {
  return String(value ?? "").trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));
}

export function isPaymentSenderPhone(value) {
  return /^01[0125][0-9]{8}$/.test(normalizePaymentSenderPhone(value));
}
