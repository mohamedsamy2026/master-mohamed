import {requireAdmin} from '../_shared/auth.ts';
import {corsResponse as json, preflight} from '../_shared/cors.ts';
import {clearChat} from '../_shared/firebase.ts';
import {cleanupStudentTelegram} from '../_shared/telegram.ts';
Deno.serve(async req=>{
 const options=preflight(req);if(options)return options;
 try{
  if(req.method!=='POST')return json({error:'Method not allowed'},405);
  const {db,user}=await requireAdmin(req);const {studentId}=await req.json();
  if(typeof studentId!=='string'||!(/^[0-9a-f-]{36}$/i.test(studentId))||studentId===user.id)return json({error:'Invalid student'},400);
  const {data}=await db.from('profiles').select('role').eq('id',studentId).single();if(data?.role!=='student')return json({error:'Not a student'},400);
  // Delete all private chat messages and attachments before deleting the identity.
  // If Firebase fails, never delete Auth, to avoid orphaned private data.
  const deletedChatMessages=await clearChat(studentId);
  const telegramCleanup=await cleanupStudentTelegram(studentId);
  const {error}=await db.auth.admin.deleteUser(studentId);
  if(error)throw Error(`Auth delete failed; chat already removed: ${error.message}`);
  return json({ok:true,deletedChatMessages,telegramCleanup});
 }catch(e){console.error('delete-student',String(e));return json({error:'تعذّر حذف حساب الطالب. راجع سجلات الخدمة لمعرفة السبب.'},500);}
});
