import { isBackendConfigured, requireSupabase, unwrap } from '../lib/supabaseClient';

export const ADMIN_RESULTS_CHANGED = 'alghazi:admin-results-changed';
export const ADMIN_REQUESTS_SEEN = 'alghazi:admin-requests-seen';

export async function markAdminRequestsSeen(kind, ids) {
  if (isBackendConfigured && ids.length) {
    await unwrap(requireSupabase().rpc('mark_admin_requests_seen', { p_kind: kind, p_ids: ids }));
    window.dispatchEvent(new Event(ADMIN_REQUESTS_SEEN));
  }
}

export async function getAdminUnreadCounts(kind = null) {
  if (!isBackendConfigured) return { subscriptions: 0, books: 0, needsGrading: 0 };
  return unwrap(requireSupabase().rpc("admin_unread_counts", { p_seen: kind }));
}

