// A short-lived, in-memory cache scoped to one authenticated user. Never persist
// profiles to localStorage: switching accounts must not expose previous data.
const PROFILE_TTL_MS = 30_000;
let entry = null;

export function clearProfileCache() {
  entry = null;
}

export function rememberProfile(userId, profile) {
  if (!userId || !profile) return;
  entry = { userId, profile, loadedAt: Date.now(), pending: null };
}

export function loadProfileCached(userId, fetchProfile, { force = false } = {}) {
  if (!userId) return Promise.resolve(null);

  if (entry?.userId !== userId) {
    entry = { userId, profile: null, loadedAt: 0, pending: null };
  }
  const record = entry;
  if (!force && record.profile && Date.now() - record.loadedAt < PROFILE_TTL_MS) {
    return Promise.resolve(record.profile);
  }
  // Sharing an in-flight request prevents AuthContext, Login and dashboard
  // services from all querying profiles during the same navigation.
  if (record.pending) return record.pending;

  record.pending = Promise.resolve()
    .then(fetchProfile)
    .then((profile) => {
      if (entry === record) {
        record.profile = profile;
        record.loadedAt = Date.now();
      }
      return profile;
    })
    .finally(() => {
      if (entry === record) record.pending = null;
    });

  return record.pending;
}
