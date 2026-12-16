import questions from '../data/questions';
import {isBackendConfigured,requireSupabase,unwrap} from '../lib/supabaseClient';
import {camelize} from '../mappers/case';
import {readComplete} from '../lib/completeRead';
const mapped=r=>({...camelize(r),question:r.body,order:r.position,correctAnswer:r.question_answers?.correct_answer});
async function isAdmin(){const db=requireSupabase();const {data:{user}}=await db.auth.getUser();if(!user)return false;const row=await unwrap(db.from('profiles').select('role').eq('id',user.id).single());return row.role==='admin';}
export async function getQuestionsByExamId(examId){
 if(isBackendConfigured){
  if(await isAdmin())return (await unwrap(requireSupabase().from('questions').select('*,question_answers(correct_answer)').eq('exam_id',examId).order('position').order('id'))).map(mapped);
  const rows=await unwrap(requireSupabase().rpc('get_exam_questions',{p_exam_id:examId}));return rows.map(r=>({...mapped(r),correctAnswer:undefined}));
 }
 return questions.filter(q=>String(q.examId)===String(examId)).sort((a,b)=>a.order-b.order);
}
export async function getAllQuestions(){
 if(isBackendConfigured)return (await unwrap(requireSupabase().from('questions').select('*,question_answers(correct_answer)').order('position'))).map(mapped);
 return questions.map(q=>({...q}));
}
export async function getAdminReviewQuestions(examId) {
 if (!isBackendConfigured) return getQuestionsByExamId(examId);
 const db = requireSupabase();
 const rows = await readComplete(count => db.from('questions')
   .select('id,position,type,body,options,score,question_answers(correct_answer)', count ? { count: 'exact' } : {})
   .eq('exam_id', examId).order('position').order('id'));
 return rows.map(mapped);
}
export async function getQuestionById(id){
 if(isBackendConfigured){const r=await unwrap(requireSupabase().from('questions').select('*,question_answers(correct_answer)').eq('id',id).maybeSingle());return r?mapped(r):null;}
 return questions.find(q=>String(q.id)===String(id))||null;
}
export async function createQuestion(examId,data){
 if(isBackendConfigured){const [id]=await unwrap(requireSupabase().rpc('save_questions',{p_exam_id:examId,p_rows:[data]}));return getQuestionById(id);}
 const item={id:`question-${crypto.randomUUID()}`,examId,order:questions.filter(q=>String(q.examId)===String(examId)).length+1,...data};questions.push(item);return {...item};
}
export async function createQuestions(examId,list){
 if(isBackendConfigured){const results=[];for(let i=0;i<list.length;i+=200){const ids=await unwrap(requireSupabase().rpc('save_questions',{p_exam_id:examId,p_rows:list.slice(i,i+200)}));results.push(...ids);}return results;}
 const result=[];for(const q of list)result.push(await createQuestion(examId,q));return result;
}
export async function updateQuestion(id,patch){
 if(isBackendConfigured){const prev=await getQuestionById(id);if(!prev)throw Error('السؤال غير موجود');const payload={...prev,...patch,id,examId:prev.examId};await unwrap(requireSupabase().rpc('save_questions',{p_exam_id:prev.examId,p_rows:[payload]}));return getQuestionById(id);}
 const item=questions.find(q=>String(q.id)===String(id));if(!item)throw Error('السؤال غير موجود');Object.assign(item,patch);return {...item};
}
export async function deleteQuestion(id,examId){
 if(isBackendConfigured){
  if(!id)return false;
  const parentId=examId ?? (await getQuestionById(id))?.examId;
  if(!parentId)return false;
  return (await unwrap(requireSupabase().rpc('delete_exam_questions',{p_exam_id:parentId,p_question_id:id})))>0;
 }
 const i=questions.findIndex(q=>String(q.id)===String(id));if(i<0)return false;questions.splice(i,1);return true;
}
export async function moveQuestion(id,direction){
 if(isBackendConfigured)return unwrap(requireSupabase().rpc('move_content_item',{
   p_kind:'questions',p_id:id,p_direction:direction,
 }));
 const q=questions.find(x=>String(x.id)===String(id));if(!q)return false;const group=questions.filter(x=>String(x.examId)===String(q.examId)).sort((a,b)=>a.order-b.order);const idx=group.indexOf(q),other=group[idx+(direction==='up'?-1:1)];if(!other)return false;[q.order,other.order]=[other.order,q.order];return true;
}
export async function deleteQuestionsByExamId(examId){
 if(isBackendConfigured)return unwrap(requireSupabase().rpc('delete_exam_questions',{p_exam_id:examId,p_question_id:null}));
 const old=questions.length;for(let i=questions.length-1;i>=0;i--)if(String(questions[i].examId)===String(examId))questions.splice(i,1);return old-questions.length;
}
