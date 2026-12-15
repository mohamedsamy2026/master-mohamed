/** Escape one cell for CSV opened in Excel/LibreOffice. */
export function csvSafeCell(value, { numeric = false } = {}) {
  const text = String(value ?? "");
  // A double quote alone does not prevent spreadsheet formula execution.
  // Prevent =, +, -, @ after leading whitespace/control characters.
  const safe = !numeric && /^[\s\uFEFF]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
