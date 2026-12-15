// Short-lived client query cache. No persistence, no auth tokens, no access grants.
// Private keys must contain the relevant student id; clear everything on account changes.
const entries = new Map();
const MAX_ENTRIES = 120;

export function clearQueryCache() {
  entries.clear();
}

export function invalidateQueryPrefixes(prefixes) {
  const all = [...(Array.isArray(prefixes) ? prefixes : [prefixes])];
  if (all.some((prefix) => prefix.startsWith("master:dashboard:"))) {
    all.push("master:list:");
  }
  for (const key of entries.keys()) {
    if (all.some((prefix) => key.startsWith(prefix))) entries.delete(key);
  }
}

// Synchronous snapshot for a no-flicker return to a previously visited page.
// Expired data may be displayed while an updated request runs; callers must
// always call getCachedQuery to revalidate it. Account changes clear all keys.
export function getCachedQuerySnapshot(key) {
  return entries.get(key)?.data;
}

export function getCachedQuery(key, load, ttlMs = 0) {
  if (typeof key !== "string" || !key || typeof load !== "function") {
    throw new TypeError("Invalid query cache parameters");
  }
  const existing = entries.get(key);
  // A pending request is shared even if the previous value has expired.
  if (existing?.pending) return existing.pending;
  if (existing && Date.now() < existing.expiresAt) {
    entries.delete(key);
    entries.set(key, existing);
    return Promise.resolve(existing.data);
  }

  const record = { data: existing?.data, expiresAt: 0, pending: null };
  const task = Promise.resolve()
    .then(load)
    .then((data) => {
      if (entries.get(key) === record) {
        record.data = data;
        record.expiresAt = Date.now() + Math.max(0, ttlMs);
        record.pending = null;
        if (ttlMs <= 0) entries.delete(key);
      }
      return data;
    }, (error) => {
      // Do not cache rejected responses or stale in-flight responses.
      if (entries.get(key) === record) entries.delete(key);
      throw error;
    });
  record.pending = task;
  entries.delete(key);
  entries.set(key, record);
  while (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value);
  }
  return task;
}
