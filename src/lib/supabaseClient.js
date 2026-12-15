import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
function usableBackend() {
  if (typeof key !== 'string' || !key.trim() || key !== key.trim()) return false;
  try {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password &&
      (parsed.protocol === 'https:' || (import.meta.env.DEV && parsed.protocol === 'http:'));
  } catch { return false; }
}
export const isBackendConfigured = usableBackend();
export const supabase = isBackendConfigured ? createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}) : null;
export function requireSupabase(){if(!supabase) throw new Error('Supabase غير مهيأ. راجع ملف .env.local وSETUP_GUIDE.md');return supabase;}
export async function unwrap(query){const {data,error}=await query;if(error)throw error;return data;}
