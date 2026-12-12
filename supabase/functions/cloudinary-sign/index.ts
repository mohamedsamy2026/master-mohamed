import {requireAdmin} from '../_shared/auth.ts';
import {corsResponse as json, preflight} from '../_shared/cors.ts';
function hex(bytes:Uint8Array){return Array.from(bytes).map(v=>v.toString(16).padStart(2,'0')).join('');}
Deno.serve(async req=>{
 const options=preflight(req);if(options)return options;
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
 await requireAdmin(req);
 const {folder}=await req.json();if(!['courses','books'].includes(folder))return json({error:'Invalid folder'},400);
 const cloudName=Deno.env.get('CLOUDINARY_CLOUD_NAME'),apiKey=Deno.env.get('CLOUDINARY_API_KEY'),secret=Deno.env.get('CLOUDINARY_API_SECRET');if(!cloudName||!apiKey||!secret)return json({error:'Cloudinary not configured'},503);
 const fields={folder:`alghazi/${folder}`,timestamp:Math.floor(Date.now()/1000)};
 const input=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('&')+secret;
 const digest=await crypto.subtle.digest('SHA-1',new TextEncoder().encode(input));return json({fields,signature:hex(new Uint8Array(digest)),apiKey,cloudName});
 }catch(e){console.error("Image function error:",String(e));return json({error:"تعذّر تنفيذ عملية الصورة. تحقق من إعدادات الخدمة والصلاحيات."},500)}});
