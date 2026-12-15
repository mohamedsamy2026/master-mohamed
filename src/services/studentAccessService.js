import { isBackendConfigured, requireSupabase, unwrap } from '../lib/supabaseClient';
import { invalidateQueryPrefixes } from '../lib/queryCache';
import { clearProfileCache } from '../lib/profileCache';

const requireOnline = () => {
  if (!isBackendConfigured) throw Error('إدارة الصلاحيات تحتاج إلى الاتصال بالخادم.');
  return requireSupabase();
};

function refreshBooks(studentId) {
  invalidateQueryPrefixes([`student:owned-books:${studentId}`, `student:book-history:${studentId}`, 'master:dashboard:', 'master:list:']);
}

export async function grantStudentBook(studentId, bookId) {
  await unwrap(requireOnline().rpc('admin_grant_book', { p_student_id: studentId, p_book_id: bookId }));
  refreshBooks(studentId);
}

export async function revokeStudentBook(studentId, bookId, requestId = null) {
  const changed = await unwrap(requireOnline().rpc('admin_revoke_book', {
    p_student_id: studentId, p_book_id: bookId, p_request_id: requestId,
  }));
  refreshBooks(studentId);
  return changed;
}

export async function grantStudentCourse(studentId, courseId, plan) {
  await unwrap(requireOnline().rpc('admin_grant_course_enrollment', {
    p_student_id: studentId, p_course_id: courseId, p_plan_key: plan,
  }));
  invalidateQueryPrefixes([`student:enrollments:${studentId}`, 'master:dashboard:', 'master:list:']);
}

export async function setStudentSuspended(studentId, suspended) {
  const { data, error } = await requireOnline().functions.invoke('student-account-status', {
    body: { studentId, suspended }, signal: AbortSignal.timeout(20_000),
  });
  if (error) {
    let detail;
    try { detail = await error.context?.json?.(); } catch { /* fallback message below */ }
    throw Error(detail?.error || 'تعذّر تأكيد حالة الحساب. أعد تحميل بيانات الطالب.');
  }
  if (data?.suspended !== suspended) throw Error('تعذّر تأكيد حالة الحساب.');
  clearProfileCache();
  invalidateQueryPrefixes(['master:dashboard:', 'master:list:']);
}
