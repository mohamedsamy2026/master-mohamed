// Keep exam dates as local YYYY-MM-DDTHH:mm values; reject invalid or oversized years.
const pad = (value) => String(value).padStart(2, "0");

export function buildExamDateTime({ year, month, day, time }) {
  if (!/^\d{4}$/.test(String(year ?? ""))) return "";
  if (!/^\d{1,2}$/.test(String(month ?? ""))) return "";
  if (!/^\d{1,2}$/.test(String(day ?? ""))) return "";
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(time ?? ""))) return "";

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const [h, min] = time.split(":").map(Number);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return "";

  const validDay = new Date(y, m - 1, d, h, min);
  if (
    validDay.getFullYear() !== y || validDay.getMonth() !== m - 1 ||
    validDay.getDate() !== d || validDay.getHours() !== h ||
    validDay.getMinutes() !== min
  ) return "";

  return `${y}-${pad(m)}-${pad(d)}T${time}`;
}

export function parseExamDateTime(value) {
  const now = new Date();
  const defaults = {
    year: String(now.getFullYear()),
    month: String(now.getMonth() + 1),
    day: "",
    time: "09:00",
  };
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(String(value ?? ""));
  if (!match) return defaults;
  const parts = { year: match[1], month: String(Number(match[2])), day: String(Number(match[3])), time: match[4] };
  return buildExamDateTime(parts) ? parts : defaults;
}

export function examDateTimePreview(value) {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match || !buildExamDateTime({ year: match[1], month: match[2], day: match[3], time: `${match[4]}:${match[5]}` })) return "";
  const localDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }).format(localDate);
}
