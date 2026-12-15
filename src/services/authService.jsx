import { clearQueryCache } from "../lib/queryCache";
import { requireSupabase,unwrap } from '../lib/supabaseClient';
import { loadProfileCached, clearProfileCache } from '../lib/profileCache';
export async function signUp({email,password,name,phone,guardianPhone,gradeId,governorate}){
 return unwrap(requireSupabase().auth.signUp({email,password,options:{data:{name,phone,guardian_phone:guardianPhone,grade_id:gradeId,governorate}}}));
}
export async function signIn(identifier,password){
 const client=requireSupabase();let email=identifier.trim();
 if(!email.includes('@')){
   throw new Error('تسجيل الدخول برقم الهاتف غير متاح حاليًا. استخدم البريد الإلكتروني.');
 }
 return unwrap(client.auth.signInWithPassword({email,password}));
}
export async function signOut() {
 const response = await requireSupabase().auth.signOut();
 if (!response.error) {
  if (typeof sessionStorage !== 'undefined') {
   sessionStorage.removeItem('alghazi:recovery-time');
   sessionStorage.removeItem('alghazi:recovery-user');
  }
  clearProfileCache(); clearQueryCache();
 }
 return response;
}
export const getSession=()=>requireSupabase().auth.getSession();
export const onAuthStateChange=callback=>requireSupabase().auth.onAuthStateChange(callback);
export async function currentProfile() {
 const client = requireSupabase();
 const { data: { session }, error } = await client.auth.getSession();
 if (error) throw error;
 if (!session?.user?.id) return null;
 return loadProfileCached(session.user.id, () => unwrap(
   client.from('profiles').select('*').eq('id', session.user.id).single(),
 ));
}
export async function changePassword(currentPassword, newPassword) {
  const client = requireSupabase();
  if (!currentPassword) throw new Error('اكتب كلمة المرور الحالية.');
  if (currentPassword === newPassword) {
    throw new Error('كلمة المرور الجديدة لازم تختلف عن الحالية.');
  }

  const { data: { user }, error: userError } = await client.auth.getUser();
  if (userError || !user) throw new Error('سجل الدخول أولاً.');

  const { error: updateError } = await client.auth.updateUser({
    current_password: currentPassword,
    password: newPassword,
  });
  if (updateError) {
    if (updateError.message?.includes('Invalid login credentials') ||
        updateError.message?.toLowerCase().includes('current password')) {
      throw new Error('تعذر تغيير كلمة المرور. تأكد من كلمة المرور الحالية وحاول مرة أخرى.');
    }
    throw updateError;
  }

  const { error: logoutError } = await client.auth.signOut();
  if (logoutError) {
    throw new Error('تم تغيير كلمة المرور، لكن تعذّر تسجيل الخروج تلقائيًا. سجّل خروج يدويًا ثم ادخل بكلمة المرور الجديدة.');
  }
  clearProfileCache();
  clearQueryCache();
  return { ok: true };
}
