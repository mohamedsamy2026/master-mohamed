import { adminClient } from './auth.ts';

type Db = ReturnType<typeof adminClient>;
export const publicImageId = /^alghazi\/(courses|books)\/[a-zA-Z0-9_\/-]{1,195}$/;
export async function retireCatalogImage(db: Db, publicId: string) {
  if (!publicImageId.test(publicId)) throw Error('invalid catalog image');
  const reserved = await db.rpc('reserve_catalog_media_delete', { p_public_id: publicId });
  if (reserved.error) throw reserved.error;
  if (reserved.data !== true) return 'retained';
  const cloud = Deno.env.get('CLOUDINARY_CLOUD_NAME');
  const key = Deno.env.get('CLOUDINARY_API_KEY');
  const secret = Deno.env.get('CLOUDINARY_API_SECRET');
  if (!cloud || !key || !secret) throw Error('catalog media service unavailable');
  const timestamp = String(Math.floor(Date.now()/1000));
  const digest = await crypto.subtle.digest('SHA-1',new TextEncoder().encode(`public_id=${publicId}&timestamp=${timestamp}${secret}`));
  const signature = Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,'0')).join('');
  const form = new URLSearchParams({public_id:publicId,timestamp,api_key:key,signature});
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/destroy`, {
    method:'POST',body:form,signal:AbortSignal.timeout(9000),
  });
  const result = await response.json().catch(()=>null);
  if (!response.ok || !['ok','not found'].includes(result?.result)) throw Error('catalog media destroy unconfirmed');
  const saved = await db.from('catalog_media_tickets').update({state:'removed'}).eq('public_id',publicId).eq('state','retiring');
  if (saved.error) throw saved.error;
  return 'removed';
}

export async function sweepCatalogMedia(db: Db) {
  const now = new Date().toISOString();
  const {data,error} = await db.from('catalog_media_tickets').select('public_id,state,next_check')
    .in('state',['issued','retiring','used']).lte('next_check',now).order('next_check').limit(1);
  if (error) throw error;
  const ticket = data?.[0];
  if (!ticket) return;
  const result = await retireCatalogImage(db,ticket.public_id);
  if (result==='retained' && ticket.state==='used') {
    const deferred = await db.from('catalog_media_tickets').update({next_check:'infinity'})
      .eq('public_id',ticket.public_id).eq('state','used').eq('next_check',ticket.next_check);
    if (deferred.error) throw deferred.error;
  }
}
