import {delDoc,getDoc,listDocs,putDoc,readBytes,safeUid} from './firebase.ts';

const token=()=>{const x=Deno.env.get('TELEGRAM_BOT_TOKEN');if(!x)throw Error('Telegram bot not configured');return x;};
const adminChat=()=>{const x=Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');if(!x)throw Error('Telegram admin chat not configured');return x;};
export async function telegram(method:string,body:Record<string,unknown>){
 const response=await fetch(`https://api.telegram.org/bot${token()}/${method}`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 });
 const parsed=await response.json();
 if(!response.ok||!parsed.ok)throw Error(`Telegram ${method}: ${parsed.description||response.status}`);
 return parsed.result;
}
export async function sendChatToMaster(uid:string,text:string,storagePath?:string|null){
 safeUid(uid);
 const markup={inline_keyboard:[[{text:'الرد على الطالب',callback_data:`chat:${uid}`}]]};
 let message:any;
 if(storagePath){
   const bytes=await readBytes(storagePath);
   if(bytes.length>600000)throw Error('Chat attachment exceeds Telegram limit for this project');
   const isJpeg=storagePath.endsWith('.jpg');
   const method=isJpeg?'sendPhoto':'sendDocument';
   const form=new FormData();form.set('chat_id',adminChat());form.set('caption',text.slice(0,900));
   form.set('reply_markup',JSON.stringify(markup));
   form.set(isJpeg?'photo':'document',new Blob([bytes],{type:isJpeg?'image/jpeg':'image/webp'}),isJpeg?'chat-image.jpg':'chat-image.webp');
   const response=await fetch(`https://api.telegram.org/bot${token()}/${method}`,{method:'POST',body:form});
   const data=await response.json();if(!response.ok||!data.ok)throw Error(`Telegram ${method}: ${data.description||response.status}`);
   message=data.result;
 }else{
   message=await telegram('sendMessage',{chat_id:adminChat(),text,reply_markup:markup});
 }
 await putDoc(`telegram_map/${message.message_id}`,{uid,chatId:String(message.chat.id),createdAt:new Date().toISOString()});
 await putDoc(`telegram_ref/${uid}/messages/${message.message_id}`,{chatId:String(message.chat.id),createdAt:new Date().toISOString()});
 return message.message_id as number;
}
export async function cleanupStudentTelegram(uid:string){
 safeUid(uid);let deletedRemote=0,failedRemote=0;
 // Delete copies where Telegram still permits it (generally within 48 hours).
 // Remote deletes are best effort; never abandon cleanup of local references.
 for(;;){
  const {items}=await listDocs(`telegram_ref/${uid}/messages`,100);
  if(items.length===0)break;
  for(const item of items){
   try{await telegram('deleteMessage',{chat_id:item.chatId||adminChat(),message_id:Number(item.id)});deletedRemote++;}
   catch{failedRemote++;}
   await delDoc(`telegram_ref/${uid}/messages/${item.id}`);
   await delDoc(`telegram_map/${item.id}`).catch(()=>{});
  }
 }
 await delDoc(`telegram_ref/${uid}`).catch(()=>{});
 // Clear delayed messages so deletion doesn't cause a later Telegram delivery.
 let pageToken='';do{const page=await listDocs('telegram_pending',100,pageToken);
   for(const pending of page.items)if(pending.uid===uid)await delDoc(`telegram_pending/${pending.id}`);
   pageToken=page.nextPageToken;
 }while(pageToken);
 const adminId=Deno.env.get('TELEGRAM_ADMIN_USER_ID');
 if(adminId){const selected=await getDoc(`telegram_selected/${adminId}`);
   if(selected?.uid===uid)await delDoc(`telegram_selected/${adminId}`);}
 return {deletedRemote,failedRemote};
}
export async function deliverPendingChats(max=15){
 let delivered=0,failed=0;
 const {items}=await listDocs('telegram_pending',max);
 for(const job of items){
  try{const uid=safeUid(String(job.uid));
   await sendChatToMaster(uid,String(job.text||'').slice(0,4000),job.storagePath?String(job.storagePath):null);
   await delDoc(`telegram_pending/${job.id}`);delivered++;
  }catch(e){failed++;console.error('pending telegram delivery',String(e));}
 }
 return {delivered,failed};
}
