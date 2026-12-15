import { getAdminCachedRead } from "../lib/adminRpc";
import { readComplete } from "../lib/completeRead";
import { isBackendConfigured, requireSupabase, unwrap } from "../lib/supabaseClient";
import { getStudents } from "./studentService";
import { getGradeLabel } from "../utils/gradeUtils";

const CATALOG_TTL = 30_000;

export function adminOptions(table, labelColumn, configure = query => query, scope = "") {
  return getAdminCachedRead(`options:${table}:${scope}`, async () => {
    const db = requireSupabase();
    const rows = await readComplete(count => configure(
      db.from(table).select(`id,${labelColumn}`, count ? { count: "exact" } : {})
    ).order(labelColumn).order("id"));
    return rows.map(row => ({ id: row.id, label: row[labelColumn] }));
  }, CATALOG_TTL);
}

export async function adminStudentOptions(search, page, selectedId) {
  if (!isBackendConfigured) {
    const all = await getStudents();
    const students = all.filter(student => student.name.toLowerCase().includes(search.trim().toLowerCase()));
    const map = student => ({ id: student.id, label: student.name, gradeLabel: getGradeLabel(student.grade) });
    const selected = all.find(student => student.id === selectedId);
    return { items: students.slice((page - 1) * 30, page * 30).map(map),
      selected: selected && map(selected), hasMore: students.length > page * 30 };
  }
  return getAdminCachedRead(`student-picker:${JSON.stringify([search, page, selectedId])}`, async () => {
    const data = await unwrap(requireSupabase().rpc("admin_student_picker", {
      p_search: search, p_page: page, p_selected: selectedId === "all" ? null : selectedId || null,
    }));
    const map = row => ({ id: row.id, label: row.name, gradeLabel: getGradeLabel(row.grade_id) });
    return { items: data.items.map(map), selected: data.selected ? map(data.selected) : null, hasMore: data.hasMore };
  });
}
