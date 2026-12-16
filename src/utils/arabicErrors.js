const arRegex = /[\u0600-\u06FF]/;

export function toArabicError(error, fallback = "حدث خطأ غير متوقع. يُرجى المحاولة مرة أخرى.") {
  const message = String(error?.message || error || "").trim();
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || 0);
  const lower = message.toLowerCase();
  if (code === 'user_banned' || lower.includes('account suspended')) return 'حساب الطالب موقوف مؤقتًا. تواصل مع الدعم.';
  if (lower.includes('digital book access denied')) return 'التحميل متاح فقط لحساب يملك النسخة الإلكترونية.';
  if (lower.includes('student grade mismatch')) return 'الصف الدراسي للطالب لا يطابق الصف المحدد لهذا المحتوى.';
  if (lower.includes('active enrollment already exists')) return 'يوجد اشتراك نشط لهذا الكورس. استخدم تمديد الاشتراك الحالي.';
  if (lower.includes('book already owned')) return 'الطالب يملك هذا الكتاب بالفعل.';
  if (lower.includes('pending book request exists')) return 'يوجد طلب شراء معلّق لهذا الكتاب.';
  if (lower.includes('invalid google drive file url')) return 'أدخل رابط ملف Google Drive صالحًا، مثل رابط عرض ملف.';
  if (lower.includes('book format would remove acquired rights')) return 'نوع الكتاب الجديد يلغي حقوق ملكيات فعّالة أو طلبات معلّقة.';
  if (lower.includes("exam questions locked"))
    return "لا يمكن تغيير أسئلة هذا الاختبار لارتباطها بمحاولات أو نتائج محفوظة.";
  if (lower.includes("exam unavailable"))
    return "الاختبار غير متاح حاليًا. راجع موعده وصلاحية الاشتراك.";
  if (lower.includes("exam expired without saved answers")) return "انتهى الوقت دون إجابات محفوظة، ولم تُسجّل نتيجة.";
  if (lower.includes("exam essay too long")) return "الحد الأقصى للإجابة المقالية 4000 حرف.";
  if (lower.includes("exam draft too large")) return "حجم المسودة تجاوز الحد المسموح.";
  if (lower.includes("invalid student name")) return "أدخل اسمًا صحيحًا من 3 إلى 100 حرف.";
  if (lower.includes("invalid student phone")) return "رقم هاتف الطالب غير صالح.";
  if (lower.includes("invalid guardian phone")) return "رقم هاتف ولي الأمر غير صالح.";
  if (lower.includes("same guardian phone")) return "رقم ولي الأمر يجب أن يكون مختلفًا عن رقم الطالب.";
  if (lower.includes("transaction id already used")) return "رقم عملية التحويل مستخدم بالفعل.";
  if (lower.includes("enrollment changed") || lower.includes("enrollment ended or missing"))
    return "تغيّر الاشتراك أو انتهى منذ فتح النافذة. حدّث القائمة ثم راجع الطلب.";
  if (lower.includes("invalid imported")) return "يوجد سؤال غير صالح في الملف. راجع الأنواع والخيارات والدرجات.";

  if (code === "23505" || lower.includes("duplicate key") || lower.includes("unique constraint")) {
    if (lower.includes("phone")) return "رقم الهاتف مسجل بالفعل، يُرجى استخدام رقم آخر.";
    if (lower.includes("email")) return "البريد الإلكتروني مسجل بالفعل، يُرجى استخدام بريد آخر.";
    return "هذه البيانات مسجلة بالفعل. يُرجى مراجعتها والمحاولة مرة أخرى.";
  }
  if (lower.includes("database error saving new user")) {
    return "تعذّر إنشاء الحساب. تأكد من أن رقم الهاتف والبريد الإلكتروني غير مستخدمين، ثم حاول مرة أخرى.";
  }
  if (lower.includes("email change") || lower.includes("change email"))
    return "تعذر بدء تغيير البريد. تأكد من عنوان البريد أو جرّب مرة أخرى بعد قليل.";
  if (lower.includes("email rate limit exceeded") || lower.includes("email sending"))
    return "تعذر إرسال رسالة البريد الآن. انتظر قليلًا وحاول مرة أخرى.";
  if (lower.includes("email address is invalid") || lower.includes("invalid email"))
    return "البريد الإلكتروني غير صحيح. اكتبه بصيغة صحيحة ثم حاول مرة أخرى.";
  if (lower.includes("same password") || lower.includes("same as the old password"))
    return "كلمة المرور الجديدة لازم تختلف عن القديمة.";
  if (lower.includes("user already registered") || lower.includes("email already")) return "البريد الإلكتروني مسجل بالفعل.";
  if (lower.includes("invalid login credentials") || lower.includes("invalid credentials")) return "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
  if (lower.includes("email not confirmed")) return "يُرجى تأكيد بريدك الإلكتروني قبل تسجيل الدخول.";
  if (code === "weak_password" || lower.includes("weak password") || lower.includes("password should be")) {
    const minimum = lower.match(/(?:at least|minimum)\s+(\d+)\s+characters?/);
    if (minimum) return `الخادم بيطلب كلمة مرور من ${minimum[1]} أحرف على الأقل.`;
    const reasons = error?.weakPassword?.reasons || error?.weak_password?.reasons || [];
    if (reasons.includes('pwned')) return "كلمة المرور دي معروفة أو سبق تسريبها. اختار كلمة مختلفة لحماية حسابك.";
    if (reasons.includes('characters')) return "إعدادات الأمان بتطلب تنويع حروف كلمة المرور. اختار كلمة مختلفة.";
    return "الخادم رفض كلمة المرور لأنها ضعيفة. اختار كلمة مختلفة أقوى.";
  }
  if (lower.includes("rate limit") || status === 429 || lower.includes("too many requests")) return "محاولات كثيرة خلال وقت قصير. انتظر قليلًا ثم حاول مجددًا.";
  if (lower.includes("jwt expired") || lower.includes("session expired") || status === 401) return "انتهت جلسة تسجيل الدخول. سجّل الدخول مرة أخرى.";
  if (lower.includes("row level security") || lower.includes("permission denied") || status === 403) return "ليست لديك صلاحية لتنفيذ هذه العملية.";
  if (lower.includes("fetch failed") || lower.includes("failed to fetch") || lower.includes("network") || lower.includes("timeout") || lower.includes("load failed")) return "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.";
  if (status >= 500 || lower.includes("internal server error") || lower.includes("service unavailable")) return "الخدمة غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.";
  if (arRegex.test(message) && !/[a-z]{8,}/i.test(message)) return message;
  return fallback;
}
