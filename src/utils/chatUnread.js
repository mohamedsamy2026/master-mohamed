const validRevision = value => Number.isSafeInteger(value) && value >= 0;

export function readChatReceipt(storage, key) {
  const empty = { cursor: 0, resetAt: 0, initialized: false, unread: {}, seenAhead: {} };
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!saved || !validRevision(saved.cursor) || !validRevision(saved.resetAt)) return empty;
    const revisions = value => Object.fromEntries(Object.entries(value ?? {}).filter(([, n]) => validRevision(n)));
    return { ...empty, cursor: saved.cursor, resetAt: saved.resetAt, initialized: saved.initialized === true,
      unread: revisions(saved.unread), seenAhead: revisions(saved.seenAhead) };
  } catch {
    return empty;
  }
}

export function applyChatActivity(state, scan, page) {
  const resetAt = page.resetAt ?? (page.reset ? page.cursor : 0);
  if (resetAt > (scan?.resetAt ?? state.resetAt)) {
    return { state, scan: { cursor: 0, resetAt, unread: {} }, more: true, arrived: false };
  }
  if (!scan && !page.messages.length && state.initialized && page.cursor === state.cursor && !page.hasMore) {
    return { state, scan: null, more: false, arrived: false };
  }

  const unread = { ...(scan ? scan.unread : state.unread) };
  let arrived = false;
  for (const item of page.messages) {
    if (item.senderRole !== 'master' || !validRevision(item.revision) || Object.hasOwn(state.seenAhead, item.id)) continue;
    const isNew = item.revision > state.cursor && !Object.hasOwn(state.unread, item.id);
    if (isNew || Object.hasOwn(state.unread, item.id)) unread[item.id] = item.revision;
    if (isNew) arrived = true;
  }
  if (scan && page.hasMore) {
    return { state, scan: { ...scan, cursor: page.cursor, unread }, more: true, arrived: false };
  }
  const cursor = Math.max(state.cursor, page.cursor);
  return {
    scan: null,
    more: page.hasMore,
    arrived: state.initialized && (scan ? Object.entries(unread).some(([id, revision]) =>
      revision > state.cursor && !Object.hasOwn(state.unread, id)) : arrived),
    state: {
      cursor, unread, resetAt: scan?.resetAt ?? state.resetAt,
      initialized: state.initialized || !page.hasMore,
      seenAhead: Object.fromEntries(Object.entries(state.seenAhead).filter(([, revision]) => revision > cursor)),
    },
  };
}

export function markChatMessagesRead(state, scan, visible) {
  const unread = { ...state.unread };
  const seenAhead = { ...state.seenAhead };
  const scanning = scan && { ...scan, unread: { ...scan.unread } };
  let changed = false;
  for (const { id, revision } of visible) {
    if (!validRevision(revision)) continue;
    if (Object.hasOwn(unread, id)) {
      delete unread[id];
      changed = true;
    }
    if (revision > state.cursor && revision !== seenAhead[id]) {
      seenAhead[id] = revision;
      changed = true;
    }
    if (scanning) delete scanning.unread[id];
  }
  return { state: changed ? { ...state, unread, seenAhead } : state, scan: scanning };
}

export function soundChatMessage(context) {
  if (context?.state !== 'running') return;
  try {
    const start = context.currentTime;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.setValueAtTime(620, start);
    tone.frequency.setValueAtTime(790, start + 0.08);
    volume.gain.setValueAtTime(0.045, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
    tone.connect(volume);
    volume.connect(context.destination);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
    tone.start(start);
    tone.stop(start + 0.18);
  } catch { /* A blocked audio device must never break chat. */ }
}
