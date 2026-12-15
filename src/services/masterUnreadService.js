import { isBackendConfigured, requireSupabase, unwrap } from '../lib/supabaseClient';

export const ADMIN_RESULTS_CHANGED = 'alghazi:admin-results-changed';

export async function getAdminUnreadCounts(kind = null) {
  if (!isBackendConfigured) return { subscriptions: 0, books: 0, needsGrading: 0 };
  return unwrap(requireSupabase().rpc("admin_unread_counts", { p_seen: kind }));
}

