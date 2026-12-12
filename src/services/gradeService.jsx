import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import grades from "../data/grades";

export async function getGrades() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("grades").select("*").order("sort_order"))).map(r=>({id:r.id,label:r.label,stage:r.stage}));}

  return grades.map((grade) => ({ ...grade }));
}
