const NAME_CHARS = /^[\u064e-\u0652A-Za-zء-غف-يٱآأإةىـ '’-]+$/u;
const NAME_LETTER = /[A-Za-zء-غف-يٱآأإةى]/u;

export function studentNameError(value) {
  const name = String(value ?? "").trim();
  if (name.length < 3 || name.length > 100 || !NAME_CHARS.test(name) || !NAME_LETTER.test(name)) {
    return "أدخل اسمًا صحيحًا من 3 إلى 100 حرف.";
  }
  return "";
}

export function studentContactEditError(values, previous = {}) {
  if (values.name !== previous.name && studentNameError(values.name)) return studentNameError(values.name);
  const phonePattern = /^\+?[0-9]{8,15}$/;
  const phoneChanged = (values.phone || "") !== (previous.phone || "");
  const guardianChanged = (values.guardianPhone || "") !== (previous.guardianPhone || "");
  if (phoneChanged && values.phone && !phonePattern.test(values.phone)) return "رقم الهاتف يجب أن يحتوي على 8 إلى 15 رقمًا.";
  if (guardianChanged && values.guardianPhone && !phonePattern.test(values.guardianPhone)) return "رقم ولي الأمر يجب أن يحتوي على 8 إلى 15 رقمًا.";
  if ((phoneChanged || guardianChanged) && values.phone && values.phone === values.guardianPhone) {
    return "رقم ولي الأمر يجب أن يكون مختلفًا عن رقم الطالب.";
  }
  return "";
}
