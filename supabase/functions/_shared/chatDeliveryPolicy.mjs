export const MAX_CHAT_ATTEMPTS = 8;

export function retryChatJob(attempts, outcome, retryAfter = 0, now = Date.now()) {
  if (outcome === 'uncertain' || outcome === 'permanent') {
    return { phase: outcome === 'uncertain' ? 'uncertain' : 'failed' };
  }
  if (attempts >= MAX_CHAT_ATTEMPTS) return { phase: 'failed' };
  const delay = Math.max(Math.min(3600, 15 * 2 ** Math.max(0, attempts - 1)),
    Math.min(86400, Math.max(0, Number(retryAfter) || 0)));
  return { due_at: new Date(now + delay * 1000).toISOString() };
}

export function telegramFailure(status, providerCode, retryAfter) {
  const code = Number(providerCode || status);
  if (code === 429) return { outcome: 'retry', retryAfter };
  if (code >= 400 && code < 500) return { outcome: 'permanent' };
  return { outcome: 'uncertain' };
}
