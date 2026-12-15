import {requireAdmin} from '../_shared/auth.ts';
import { browserHandler,corsResponse as json, preflight} from '../_shared/cors.ts';
import { readLimitedJsonObject, RequestBodyError } from '../_shared/limitedJson.mjs';
import { edgeGate, logFailure } from '../_shared/edgeSafety.mjs';
function hex(bytes:Uint8Array){return Array.from(bytes).map(v=>v.toString(16).padStart(2,'0')).join('');}
Deno.serve(browserHandler(async req=>{
 const options=preflight(req);if(options)return options;
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
 const {db,user}=await requireAdmin(req);
 const {folder}=await readLimitedJsonObject(req,2048);if(!['courses','books'].includes(folder))return json({error:'Invalid folder'},400);
 const gate=await edgeGate(db,user.id,'media-admin');
 if(gate.status!==200)return json({error:'Image request limited'},gate.status);
 const cloudName=Deno.env.get('CLOUDINARY_CLOUD_NAME'),apiKey=Deno.env.get('CLOUDINARY_API_KEY'),secret=Deno.env.get('CLOUDINARY_API_SECRET');if(!cloudName||!apiKey||!secret)return json({error:'Cloudinary not configured'},503);
 const fields={public_id:`alghazi/${folder}/${crypto.randomUUID()}`,overwrite:false,timestamp:Math.floor(Date.now()/1000)};
 const ticket=await db.from('catalog_media_tickets').insert({public_id:fields.public_id});
 if(ticket.error) throw ticket.error;
 const input=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('&')+secret;
 const digest=await crypto.subtle.digest('SHA-1',new TextEncoder().encode(input));return json({fields,signature:hex(new Uint8Array(digest)),apiKey,cloudName});
 }catch(error){
  if(error instanceof RequestBodyError)return json({error:error.message},error.status);
  logFailure('catalog_media_sign',error);
  return json({error:"تعذّر تنفيذ عملية الصورة. تحقق من إعدادات الخدمة والصلاحيات."},503);
 }}));
