import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import students from "../data/students";

export async function getCurrentStudent() {
  if(isBackendConfigured){const {data:{user},error}=await requireSupabase().auth.getUser();if(error)throw error;if(!user)return null;const rows=await unwrap(requireSupabase().from("profiles").select("*").eq("id",user.id));return rows[0]?{...camelize(rows[0]),grade:rows[0].grade_id}:null;}

  return students[0];
}

export async function getStudents() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("profiles").select("*").eq("role","student").order("created_at",{ascending:false}))).map(r=>({...camelize(r),grade:r.grade_id}));}

  return [...students];
}

export async function getStudentById(studentId) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("profiles").select("*").eq("id",studentId));return rows[0]?{...camelize(rows[0]),grade:rows[0].grade_id}:null;}

  const student = students.find((item) => String(item.id) === String(studentId));
  return student ? { ...student } : null;
}

export async function updateStudent(studentId, updates = {}) {
  if(isBackendConfigured){const allowed={name:"name",phone:"phone",guardianPhone:"guardian_phone",grade:"grade_id",governorate:"governorate"};const changes=Object.fromEntries(Object.entries(updates).filter(([k])=>allowed[k]).map(([k,v])=>[allowed[k],v]));const row=await unwrap(requireSupabase().from("profiles").update(changes).eq("id",studentId).select().single());return {...camelize(row),grade:row.grade_id};}

  const student = students.find((item) => String(item.id) === String(studentId));
  if (!student) throw new Error("الطالب غير موجود.");

  const editableFields = ["name", "email", "phone", "guardianPhone", "grade", "governorate"];
  for (const field of editableFields) {
    if (Object.prototype.hasOwnProperty.call(updates, field)) student[field] = updates[field];
  }
  return { ...student };
}

export async function deleteStudent(studentId) {
  if(isBackendConfigured){const {data,error}=await requireSupabase().functions.invoke("delete-student",{body:{studentId}});if(error)throw error;if(data?.error)throw new Error("تعذّر حذف حساب الطالب. راجع إعدادات خدمة الحذف.");return data;}

  const index = students.findIndex((item) => String(item.id) === String(studentId));
  if (index === -1) return null;
  return { ...students.splice(index, 1)[0] };
}

export async function deleteAllStudents() {
  if(isBackendConfigured){throw Error("الحذف الجماعي للطلاب يحتاج عملية إدارية مؤكدة على السيرفر، ولن يُنفّذ من المتصفح");}

  const removed = students.splice(0, students.length);
  return removed.map((student) => ({ ...student }));
}
