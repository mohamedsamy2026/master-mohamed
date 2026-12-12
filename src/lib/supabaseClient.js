import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const isBackendConfigured = Boolean(url && key);
export const supabase = isBackendConfigured ? createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}) : null;
export function requireSupabase(){if(!supabase) throw new Error('Supabase غير مهيأ. راجع ملف .env.local وSETUP_GUIDE.md');return supabase;}
export async function unwrap(query){const {data,error}=await query;if(error)throw error;return data;}
