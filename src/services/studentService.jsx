import { invalidateQueryPrefixes } from "../lib/queryCache";
import { readComplete } from "../lib/completeRead";
import { studentCleanupRequest } from "./studentCleanupService";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import { loadProfileCached, rememberProfile, clearProfileCache } from "../lib/profileCache";
import students from "../data/students";

export async function getCurrentStudent() {
  if (isBackendConfigured) {
    const client = requireSupabase();
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (!session?.user?.id) { clearProfileCache(); return null; }
    const userId = session.user.id;
    const row = await loadProfileCached(userId, () => unwrap(
      client.from("profiles").select("*").eq("id", userId).single(),
    ));
    return row ? { ...camelize(row), grade: row.grade_id } : null;
  }

  return students[0];
}

export async function getStudents({ complete = false } = {}) {
  if (isBackendConfigured) {
    const query = count => requireSupabase().from('profiles').select('*', count ? { count: 'exact' } : {}).eq('role', 'student').order('created_at', { ascending: false }).order('id');
    const rows = complete ? await readComplete(query) : await unwrap(query(false));
    return rows.map(r => ({ ...camelize(r), grade: r.grade_id }));
  }

  return [...students];
}

export async function getStudentById(studentId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("profiles").select("*").eq("id",studentId));return rows[0]?{...camelize(rows[0]),grade:rows[0].grade_id}:null;}

  const student = students.find((item) => String(item.id) === String(studentId));
  return student ? { ...student } : null;
}

export async function updateStudent(studentId, updates = {}) {
  if(isBackendConfigured){const allowed={name:"name",phone:"phone",guardianPhone:"guardian_phone",grade:"grade_id",governorate:"governorate"};const changes=Object.fromEntries(Object.entries(updates).filter(([k])=>allowed[k]).map(([k,v])=>[allowed[k],v]));const row=await unwrap(requireSupabase().from("profiles").update(changes).eq("id",studentId).select().single());rememberProfile(studentId,row);invalidateQueryPrefixes("master:dashboard:");return {...camelize(row),grade:row.grade_id};}

  const student = students.find((item) => String(item.id) === String(studentId));
  if (!student) throw new Error("الطالب غير موجود.");

  const editableFields = ["name", "email", "phone", "guardianPhone", "grade", "governorate"];
  for (const field of editableFields) {
    if (Object.prototype.hasOwnProperty.call(updates, field)) student[field] = updates[field];
  }
  invalidateQueryPrefixes("master:dashboard:");
  return { ...student };
}

export async function deleteStudent(studentId) {
  if (isBackendConfigured) return studentCleanupRequest({ operation: "single", studentId, retry: true });

  const index = students.findIndex((item) => String(item.id) === String(studentId));
  if (index === -1) return null;
  invalidateQueryPrefixes("master:dashboard:");
  return { ...students.splice(index, 1)[0] };
}

export async function deleteAllStudents() {
  if(isBackendConfigured){throw Error("الحذف الجماعي للطلاب يحتاج عملية إدارية مؤكدة على السيرفر، ولن يُنفّذ من المتصفح");}

  const removed = students.splice(0, students.length);
  invalidateQueryPrefixes("master:dashboard:");
  return removed.map((student) => ({ ...student }));
}
