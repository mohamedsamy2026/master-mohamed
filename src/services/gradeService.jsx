import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import grades from "../data/grades";
import { getCachedQuery } from "../lib/queryCache";

export async function getGrades() {
  if (isBackendConfigured) return getCachedQuery("grades:catalog", async () => {
    const rows = await unwrap(requireSupabase().from("grades").select("id,label,stage").order("sort_order"));
    return rows.map(({ id, label, stage }) => ({ id, label, stage }));
  }, 60_000);

  return grades.map((grade) => ({ ...grade }));
}
