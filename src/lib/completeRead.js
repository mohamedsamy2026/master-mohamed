// For relatively small lookups and compatibility paths that truly need all
// rows. Large interactive tables use a server page instead.
export async function readComplete(build, size = 250) {
  const rows = [];
  const ids = new Set();
  let total;
  do {
    const { data, error, count } = await build(rows.length === 0).range(rows.length, rows.length + size - 1);
    if (error) throw error;
    if (rows.length === 0) total = count;
    if (!Number.isSafeInteger(total) || !Array.isArray(data) ||
        (data.length === 0 && rows.length < total)) {
      throw new Error('تعذّر التحقق من اكتمال القائمة. حاول مرة أخرى.');
    }
    for (const row of data) {
      if (!row.id || ids.has(row.id)) throw new Error('تغيّرت القائمة أثناء التحميل. حاول مرة أخرى.');
      ids.add(row.id);
      rows.push(row);
    }
  } while (rows.length < total);
  if (rows.length !== total) throw new Error('تغيّرت القائمة أثناء التحميل. حاول مرة أخرى.');
  return rows;
}
