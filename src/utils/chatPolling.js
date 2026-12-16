export const CHAT_PAGE_DELAY = 1500;

export function chatPollDelay(open, idle) {
  if (!open) return idle >= 180_000 ? 90_000 : 45_000;
  return idle >= 180_000 ? 24_000 : idle >= 60_000 ? 10_000 : 3_000;
}

// Web Locks are origin-scoped and released even when their tab closes.
// Only receipts go through persistent storage. Message bodies remain in React.
export function coordinateChatPoll({ locks, key, storage, interval, now = Date.now }, fetchPage) {
  if (!locks?.request || !storage) return fetchPage();
  return locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) return null;
    let previous;
    try { previous = Number(storage.getItem(key)) || 0; } catch { return fetchPage(); }
    if (now() - previous < interval - 250) return null;
    const page = await fetchPage();
    try { storage.setItem(key, String(now())); } catch { /* Storage may be unavailable. */ }
    return page;
  });
}
