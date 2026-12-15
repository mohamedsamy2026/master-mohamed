import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizePaymentMethod } from "../src/mappers/paymentMethod.js";

test("Supabase payment-method read keeps the WhatsApp support number", () => {
  const method = normalizePaymentMethod({
    id: "vodafone-cash", account_number: "01010101010",
    support_whatsapp: "01115083459", is_active: true,
  });
  assert.equal(method.supportWhatsApp, "01115083459");
  assert.equal(method.accountNumber, "01010101010");
  assert.equal(method.isActive, true);
});

test("payment methods already mapped in local data still use the same field", () => {
  const method = normalizePaymentMethod({
    id: "vodafone-cash", accountNumber: "01010101010",
    supportWhatsApp: "01234567890", isActive: true,
  });
  assert.equal(method.supportWhatsApp, "01234567890");
});

test("admin payment method read and save paths use the same mapping", () => {
  const source = readFileSync(new URL("../src/services/paymentMethodService.jsx", import.meta.url), "utf8");
  assert.match(source, /getAllPaymentMethods\(\)[\s\S]*?map\(normalizePaymentMethod\)/);
  assert.match(source, /updatePaymentMethod\([\s\S]*?saved = normalizePaymentMethod\(/);
  const settings = readFileSync(new URL("../src/services/masterSettingsService.jsx", import.meta.url), "utf8");
  assert.match(settings, /saved\.supportWhatsApp !== supportWhatsApp/);
});
