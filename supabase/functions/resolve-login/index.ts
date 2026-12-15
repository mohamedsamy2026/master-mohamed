import {adminClient} from '../_shared/auth.ts';
import {readLimitedJsonObject, RequestBodyError} from '../_shared/limitedJson.mjs';
import { browserHandler, corsResponse as response, preflight } from '../_shared/cors.ts';
const generic=()=>response({error:'بيانات الدخول غير صحيحة'},401);
async function digest(s:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
Deno.serve(browserHandler(async req=>{
 const options=preflight(req);if(options)return options;
 if(req.method!=='POST')return response({error:'Method not allowed'},405);
 try{
  let payload;
  try { payload = await readLimitedJsonObject(req, 2048); }
  catch (error) { return error instanceof RequestBodyError && error.status === 413
    ? response({error:'طلب كبير جدًا'},413) : generic(); }
  const {phone,password}=payload;if(typeof phone!=='string'||!/^01[0125][0-9]{8}$/.test(phone)||typeof password!=='string'||password.length>256)return generic();
  const db=adminClient();const ip=req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown';
  const salt=Deno.env.get('LOGIN_RATE_LIMIT_SALT');if(!salt||salt.length<20)return response({error:'Phone authentication is not configured'},503);
  const [origin,account]=await Promise.all([digest(`${salt}:origin:${ip.slice(0,150)}`),digest(`${salt}:account:${phone}`)]);
  const {data:allowed,error:limitError}=await db.rpc('reserve_phone_login',{p_origin:origin,p_account:account});
  if(limitError||typeof allowed!=='boolean')return response({error:'تعذّر التحقق من حدود محاولات الدخول. حاول لاحقًا.'},503);
  if(!allowed)return response({error:'محاولات كثيرة. حاول بعد ربع ساعة'},429);
  const {data:profile}=await db.from('profiles').select('email').eq('phone',phone).maybeSingle();
  if(!profile?.email)return generic();
  const anon=Deno.env.get('SUPABASE_ANON_KEY'),url=Deno.env.get('SUPABASE_URL');if(!anon||!url)return response({error:'Auth not configured'},503);
  const auth=await fetch(`${url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{'Content-Type':'application/json',apikey:anon},body:JSON.stringify({email:profile.email,password}),signal:AbortSignal.timeout(10000)});
  if(!auth.ok)return generic();const session=await auth.json();
  if(!session.access_token||!session.refresh_token)return generic();
  return response({access_token:session.access_token,refresh_token:session.refresh_token});
 }catch{console.error('phone_login_failed');return generic();}
}));
