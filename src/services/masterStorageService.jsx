import { isBackendConfigured, requireSupabase } from "../lib/supabaseClient";
import { STORAGE_PROVIDER_LABELS, getLabel } from "../constants/statusLabels";

const KNOWN_PROVIDERS = ["supabase", "cloudinary", "drive", "firebase"];

export async function getMasterStorageUsage() {
  if (!isBackendConfigured) {
    return { storage: [], notifications: null, updatedAt: null, cached: false,
      warning: "يلزم إعداد Supabase لعرض قياسات المساحة والإشعارات الحقيقية." };
  }

  const { data, error } = await requireSupabase().functions.invoke("storage-usage", { body: {} });
  if (error) throw error;
  if (data?.error) throw Error(data.error);
  if (!Array.isArray(data?.providers)) throw Error("بيانات مراقبة المساحة غير صحيحة.");

  const storage = KNOWN_PROVIDERS.map((provider) => {
    const source = data.providers.find((item) => item.provider === provider) || {};
    const used = Number.isFinite(source.usedBytes) ? source.usedBytes : null;
    const limit = Number.isFinite(source.limitBytes) && source.limitBytes > 0 ? source.limitBytes : null;
    const percentage = used != null && limit != null
      ? Math.min(100, Math.round((used / limit) * 100)) : null;

    return {
      ...source, provider,
      label: getLabel(STORAGE_PROVIDER_LABELS, provider, provider),
      usedBytes: used, limitBytes: limit,
      remainingBytes: used != null && limit != null ? Math.max(0, limit - used) : null,
      percent: percentage,
      level: percentage == null ? "unknown" : percentage >= 90 ? "danger" : percentage >= 80 ? "warning" : "ok",
    };
  });

  return {
    storage,
    notifications: data.notifications ? {
      ...data.notifications,
      workerStale: Boolean(data.notifications.workerLastRunAt) &&
        Date.now() - new Date(data.notifications.workerLastRunAt).getTime() > 10 * 60 * 1000,
    } : null,
    updatedAt: data.updatedAt || null, cached: Boolean(data.cached), warning: null,
  };
}
