import { useState } from "react";
import { buildExamDateTime, examDateTimePreview, parseExamDateTime } from "../../../utils/examDateTime";
import { inputClass } from "./masterStyles";

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

export default function MasterExamDateTimeField({ label, name, value, onChange }) {
  const [parts, setParts] = useState(() => parseExamDateTime(value));
  const calendarYear = new Date().getFullYear();
  const years = Array.from({ length: 26 }, (_, index) => calendarYear - 5 + index);
  if (parts.year && !years.includes(Number(parts.year))) years.push(Number(parts.year));
  years.sort((left, right) => left - right);
  const dateTime = buildExamDateTime(parts);
  const preview = examDateTimePreview(dateTime);

  const updatePart = (part, nextValue) => {
    const nextParts = { ...parts, [part]: nextValue };
    setParts(nextParts);
    onChange(name, buildExamDateTime(nextParts));
  };

  return (
    <fieldset className="min-w-0 rounded-xl border border-white/10 p-3 sm:p-4">
      <legend className="px-1 text-xs font-extrabold text-white/75">{label} <span className="text-gold">*</span></legend>
      <div className="grid grid-cols-3 gap-2" dir="rtl">
        <label className="min-w-0">
          <span className="mb-1 block text-xs text-white/55">اليوم</span>
          <select aria-label={`${label} - اليوم`} className={`${inputClass} px-2`} value={parts.day} onChange={(event) => updatePart("day", event.target.value)} required>
            <option value="" className="bg-[#0c1a2b] text-white">اليوم</option>
            {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => <option key={day} value={day} className="bg-[#0c1a2b] text-white">{day}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className="mb-1 block text-xs text-white/55">الشهر</span>
          <select aria-label={`${label} - الشهر`} className={`${inputClass} px-2`} value={parts.month} onChange={(event) => updatePart("month", event.target.value)} required>
            {MONTHS.map((month, index) => <option key={month} value={index + 1} className="bg-[#0c1a2b] text-white">{month}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className="mb-1 block text-xs text-white/55">السنة</span>
          <select aria-label={`${label} - السنة`} className={`${inputClass} px-2`} value={parts.year} onChange={(event) => updatePart("year", event.target.value)} required>
            {years.map((year) => <option key={year} value={year} className="bg-[#0c1a2b] text-white">{year}</option>)}
          </select>
        </label>
      </div>
      <label className="mt-3 block">
        <span className="mb-1 block text-xs text-white/55">الساعة</span>
        <input aria-label={`${label} - الساعة`} type="time" dir="ltr" className={inputClass} value={parts.time} onChange={(event) => updatePart("time", event.target.value)} required />
      </label>
      <p className={`mt-2 min-h-5 text-xs font-bold ${parts.day && !dateTime ? "text-danger" : "text-white/55"}`} aria-live="polite">
        {preview ? `الموعد المختار: ${preview}` : parts.day ? "اختار يومًا صحيحًا للشهر والسنة، وحدد الساعة." : "اختار اليوم والشهر والسنة والساعة."}
      </p>
    </fieldset>
  );
}
