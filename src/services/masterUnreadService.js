import { isBackendConfigured, requireSupabase, unwrap } from '../lib/supabaseClient';

export async function getAdminUnreadCounts(kind = null) {
  if (!isBackendConfigured) return { subscriptions: 0, books: 0 };
  return unwrap(requireSupabase().rpc("admin_unread_counts", { p_seen: kind }));
}

