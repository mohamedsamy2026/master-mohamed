const arRegex = /[\u0600-\u06FF]/;

export function toArabicError(error, fallback = "حدث خطأ غير متوقع. يُرجى المحاولة مرة أخرى.") {
  const message = String(error?.message || error || "").trim();
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || 0);
  const lower = message.toLowerCase();

  if (code === "23505" || lower.includes("duplicate key") || lower.includes("unique constraint")) {
    if (lower.includes("phone")) return "رقم الهاتف مسجل بالفعل، يُرجى استخدام رقم آخر.";
    if (lower.includes("email")) return "البريد الإلكتروني مسجل بالفعل، يُرجى استخدام بريد آخر.";
    return "هذه البيانات مسجلة بالفعل. يُرجى مراجعتها والمحاولة مرة أخرى.";
  }
  if (lower.includes("database error saving new user")) {
    return "تعذّر إنشاء الحساب. تأكد من أن رقم الهاتف والبريد الإلكتروني غير مستخدمين، ثم حاول مرة أخرى.";
  }
  if (lower.includes("user already registered") || lower.includes("email already")) return "البريد الإلكتروني مسجل بالفعل.";
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) return "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
  if (lower.includes("email not confirmed")) return "يُرجى تأكيد بريدك الإلكتروني قبل تسجيل الدخول.";
  if (lower.includes("weak password") || lower.includes("password should be")) return "كلمة المرور ضعيفة. اختر كلمة مرور أقوى.";
  if (lower.includes("rate limit") || status === 429 || lower.includes("too many requests")) return "محاولات كثيرة خلال وقت قصير. انتظر قليلًا ثم حاول مجددًا.";
  if (lower.includes("jwt expired") || lower.includes("session expired") || status === 401) return "انتهت جلسة تسجيل الدخول. سجّل الدخول مرة أخرى.";
  if (lower.includes("row level security") || lower.includes("permission denied") || status === 403) return "ليست لديك صلاحية لتنفيذ هذه العملية.";
  if (lower.includes("fetch failed") || lower.includes("failed to fetch") || lower.includes("network") || lower.includes("timeout") || lower.includes("load failed")) return "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.";
  if (status >= 500 || lower.includes("internal server error") || lower.includes("service unavailable")) return "الخدمة غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.";
  if (arRegex.test(message) && !/[a-z]{8,}/i.test(message)) return message;
  return fallback;
}
