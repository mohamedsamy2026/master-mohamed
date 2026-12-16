import {delDoc,getDoc,listDocs,putDoc,readBytes,safeUid,studentTelegramDocuments} from './firebase.ts';
import { telegramFailure } from './chatDeliveryPolicy.mjs';

export class TelegramDeliveryError extends Error {
 constructor(public readonly outcome: string, public readonly retryAfter?: number) { super('Telegram delivery failed'); }
}
async function telegramResult(response: Response) {
 const data = await response.json().catch(() => null);
 if (response.ok && data?.ok) return data.result;
 const failure = telegramFailure(response.status, data?.error_code, data?.parameters?.retry_after);
 throw new TelegramDeliveryError(failure.outcome, failure.retryAfter);
}

const token=()=>{const x=Deno.env.get('TELEGRAM_BOT_TOKEN');if(!x)throw Error('Telegram bot not configured');return x;};
const adminChat=()=>{const x=Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');if(!x)throw Error('Telegram admin chat not configured');return x;};
export async function telegram(method:string,body:Record<string,unknown>){
 const response=await fetch(`https://api.telegram.org/bot${token()}/${method}`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10_000)
 });
 return telegramResult(response);
}
export async function sendChatToMaster(uid:string,text:string,storagePath?:string|null, uploadedBytes?:Uint8Array){
 safeUid(uid);
 const markup={inline_keyboard:[[{text:'الرد على الطالب',callback_data:`chat:${uid}`}]]};
 let message:any;
 const captionPending = Boolean(storagePath && text.length>1024);
 if(storagePath){
   let bytes: Uint8Array;
   try { bytes = uploadedBytes ?? await readBytes(storagePath); }
   catch { throw new TelegramDeliveryError('retry'); }
   if(bytes.length>600000)throw Error('Chat attachment exceeds Telegram limit for this project');
   const isJpeg=storagePath.endsWith('.jpg');
   const method=isJpeg?'sendPhoto':'sendDocument';
   const form=new FormData();form.set('chat_id',adminChat());
   form.set('caption',captionPending ? 'صورة من الطالب. يُرسل النص المصاحب في رسالة منفصلة.' : text);
   form.set('reply_markup',JSON.stringify(markup));
   form.set(isJpeg?'photo':'document',new Blob([Uint8Array.from(bytes)],{type:isJpeg?'image/jpeg':'image/webp'}),isJpeg?'chat-image.jpg':'chat-image.webp');
   const response=await fetch(`https://api.telegram.org/bot${token()}/${method}`,{method:'POST',body:form,signal:AbortSignal.timeout(10_000)});
   message=await telegramResult(response);
 }else{
   message=await telegram('sendMessage',{chat_id:adminChat(),text,reply_markup:markup});
 }
 if (!Number.isSafeInteger(message?.message_id) || message?.chat?.id == null) throw new TelegramDeliveryError('uncertain');
 return { remote_message_id: message.message_id as number, remote_chat_id: String(message.chat.id), captionPending };
}

export async function saveTelegramReplyMapping(uid:string,messageId:number,chatId:string) {
 const createdAt = new Date().toISOString();
 await putDoc(`telegram_ref/${uid}/messages/${messageId}`,{chatId,createdAt});
 await putDoc(`telegram_map/${messageId}`,{uid,chatId,createdAt});
}
export async function cleanupStudentTelegramPhase(uid:string, phase:'telegram'|'legacy'|'processed') {
 safeUid(uid);
 if(phase!=='telegram') {
   const collection=phase==='legacy'?'telegram_pending':'telegram_processed';
   const items=await studentTelegramDocuments(collection,uid);
   for(const item of items) await delDoc(`${collection}/${item.id}`);
   return { done: items.length===0, failedRemote: 0 };
 }
 const {items}=await listDocs(`telegram_ref/${uid}/messages`,3);
 let failedRemote=0;
 for(const item of items) {
   try { await telegram('deleteMessage',{chat_id:item.chatId||adminChat(),message_id:Number(item.id)}); }
   catch { failedRemote++; }
   await delDoc(`telegram_map/${item.id}`);
   await delDoc(`telegram_ref/${uid}/messages/${item.id}`);
 }
 if(items.length) return {done:false,failedRemote};
 const owner=Deno.env.get('TELEGRAM_ADMIN_USER_ID');
 if(owner && (await getDoc(`telegram_selected/${owner}`))?.uid===uid) {
   await delDoc(`telegram_selected/${owner}`);
 }
 await delDoc(`telegram_ref/${uid}`);
 return {done:true,failedRemote};
}

export async function cleanupStudentTelegram(uid:string) {
  let failedRemote = 0;
  for (const phase of ['telegram','legacy','processed'] as const) {
    for (;;) {
      const result = await cleanupStudentTelegramPhase(uid,phase);
      failedRemote += result.failedRemote;
      if (result.done) break;
    }
  }
  return { failedRemote };
}
