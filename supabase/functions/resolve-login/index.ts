import {adminClient,json} from '../_shared/auth.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const response=(x:unknown,status=200)=>{const r=json(x,status);Object.entries(headers).forEach(([k,v])=>r.headers.set(k,v));return r;};
const generic=()=>response({error:'بيانات الدخول غير صحيحة'},401);
async function digest(s:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return response({error:'Method not allowed'},405);
 try{
  const {phone,password}=await req.json();if(typeof phone!=='string'||!/^01[0125][0-9]{8}$/.test(phone)||typeof password!=='string'||password.length>256)return generic();
  const db=adminClient();const ip=req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown';
  const salt=Deno.env.get('LOGIN_RATE_LIMIT_SALT');if(!salt||salt.length<20)return response({error:'Phone authentication is not configured'},503);
  const hash=await digest(`${salt}:${ip}:${phone}`);
  const {data:old}=await db.from('phone_login_limits').select('*').eq('key_hash',hash).maybeSingle();
  const recent=old&&Date.now()-new Date(old.window_started_at).getTime()<15*60*1000;
  if(recent&&old.attempt_count>=5)return response({error:'محاولات كثيرة. حاول بعد ربع ساعة'},429);
  await db.from('phone_login_limits').upsert({key_hash:hash,attempt_count:recent?old.attempt_count+1:1,window_started_at:recent?old.window_started_at:new Date().toISOString()});
  const {data:profile}=await db.from('profiles').select('email').eq('phone',phone).maybeSingle();
  if(!profile?.email)return generic();
  const anon=Deno.env.get('SUPABASE_ANON_KEY'),url=Deno.env.get('SUPABASE_URL');if(!anon||!url)return response({error:'Auth not configured'},503);
  const auth=await fetch(`${url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{'Content-Type':'application/json',apikey:anon},body:JSON.stringify({email:profile.email,password})});
  if(!auth.ok)return generic();const session=await auth.json();
  if(!session.access_token||!session.refresh_token)return generic();
  await db.from('phone_login_limits').delete().eq('key_hash',hash);
  return response({access_token:session.access_token,refresh_token:session.refresh_token});
 }catch(e){console.error('phone login failed',String(e));return generic();}
});
