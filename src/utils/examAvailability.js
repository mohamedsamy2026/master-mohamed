export function getExamAvailability(exam, now = new Date()) {
  if (!exam) return "missing";
  const current = now.getTime();
  const start = exam.startsAt ? new Date(exam.startsAt).getTime() : null;
  const end = exam.endsAt ? new Date(exam.endsAt).getTime() : null;
  if (start !== null && (!Number.isFinite(start) || current < start)) return "upcoming";
  if (end !== null && (!Number.isFinite(end) || current > end)) return "expired";
  return "available";
}
