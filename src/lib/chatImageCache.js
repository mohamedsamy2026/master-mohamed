// Private chat media is never stored in localStorage or persisted to disk.
// AuthContext clears this cache immediately when the logged-in user changes.
const images = new Map();
const pending = new Map();
const MAX_IMAGES = 24;
let generation = 0;
export const chatImageCacheVersion = () => generation;

export function clearChatImageCache() {
  generation += 1;
  images.clear();
  pending.clear();
}

export function peekChatImage(id) {
  return images.get(id) ?? null;
}

export function rememberChatImage(id, url, expectedGeneration = generation) {
  if (expectedGeneration !== generation || typeof id !== "string" || !id ||
      typeof url !== "string" || !url.startsWith("data:image/")) return;
  images.delete(id);
  images.set(id, url);
  while (images.size > MAX_IMAGES) images.delete(images.keys().next().value);
}

export function loadChatImage(id, loader) {
  if (images.has(id)) return Promise.resolve(images.get(id));
  if (pending.has(id)) return pending.get(id);
  const startedAt = generation;
  const task = Promise.resolve().then(loader).then((url) => {
    if (startedAt !== generation) return null;
    if (typeof url === "string" && url.startsWith("data:image/")) rememberChatImage(id, url);
    return peekChatImage(id);
  }).catch(() => null).finally(() => {
    if (pending.get(id) === task) pending.delete(id);
  });
  pending.set(id, task);
  return task;
}
