import { isBackendConfigured, requireSupabase } from "./supabaseClient";
import { getCachedQuery } from "./queryCache";

const missingUntil = new Map();
// The admin migrations are applied before this UI. Keep the explicit rollback
// switch and the missing-function cooldown for an older schema.
const adminPagingEnabled = import.meta.env.VITE_ENABLE_STAGE11_ADMIN_RPCS !== "false";

// Staged schema rollout: the new read-only admin RPCs are optional until their
// migration has been reviewed and applied in staging/production. Do not swallow
// authorization, validation, or network failures: only a genuinely missing RPC.
export async function callOptionalAdminRpc(name, params = {}) {
  if (!isBackendConfigured || !adminPagingEnabled) return null;
  if ((missingUntil.get(name) || 0) > Date.now()) return null;
  const { data, error } = await requireSupabase().rpc(name, params);
  if (!error) return data;
  const missing = error.code === "PGRST202" || error.code === "42883";
  if (missing) {
    // PostgREST has not exposed the new migration. Retry discovery later;
    // never keep this marker permanently across deployments.
    missingUntil.set(name, Date.now() + 60_000);
    return null;
  }
  throw error;
}

export function adminRpcPageResult(data, rows, filterOptions) {
  const page = Number(data?.page);
  const pageSize = Number(data?.pageSize);
  const total = Number(data?.total);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 ||
      !Number.isSafeInteger(total) || total < 0 || !Array.isArray(rows) ||
      rows.length !== Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize))) {
    throw new Error("تعذّر التحقق من اكتمال الصفحة. حاول مرة أخرى.");
  }
  return {
    rows,
    pagination: {
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      total,
    },
    filterOptions,
  };
}

// Admin list snapshots are short-lived and scoped to the authenticated user.
// The existing sign-out/account-switch path clears queryCache. Mutations that
// invalidate master:dashboard: additionally invalidate master:list:.
export async function getAdminCachedRead(key, load, ttlMs = 8_000) {
  if (!isBackendConfigured) return load();
  const { data, error } = await requireSupabase().auth.getSession();
  if (error) throw error;
  const userId = data?.session?.user?.id;
  if (!userId) throw new Error("يجب تسجيل الدخول لعرض بيانات الإدارة.");
  return getCachedQuery(`master:list:${userId}:${key}`, load, ttlMs);
}
