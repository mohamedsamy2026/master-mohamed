import {requireAdmin} from '../_shared/auth.ts';
import {corsResponse as json, preflight} from '../_shared/cors.ts';
Deno.serve(async req=>{
 const options=preflight(req);if(options)return options;
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{await requireAdmin(req);const {publicId}=await req.json();if(typeof publicId!=='string'||!/^alghazi\/(courses|books)\/[a-zA-Z0-9_\/-]+$/.test(publicId))return json({error:'Invalid image ID'},400);
 const cloud=Deno.env.get('CLOUDINARY_CLOUD_NAME'),key=Deno.env.get('CLOUDINARY_API_KEY'),secret=Deno.env.get('CLOUDINARY_API_SECRET');if(!cloud||!key||!secret)return json({error:'Not configured'},503);
 const timestamp=Math.floor(Date.now()/1000);const base=`public_id=${publicId}&timestamp=${timestamp}${secret}`;const digest=await crypto.subtle.digest('SHA-1',new TextEncoder().encode(base));const signature=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');const form=new FormData();for(const [k,v] of Object.entries({public_id:publicId,timestamp,api_key:key,signature}))form.set(k,String(v));const r=await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`,{method:'POST',body:form});return json(await r.json(),r.status);
 }catch(e){console.error("Image function error:",String(e));return json({error:"تعذّر تنفيذ عملية الصورة. تحقق من إعدادات الخدمة والصلاحيات."},500)}});
