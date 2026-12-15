export const CHAT_WINDOW = 50;
export const RESET_DOCUMENT = '__reset';
export function validCursor(cursor) {
  return Number.isSafeInteger(cursor) && cursor >= 0;
}

export function messageQuery(cursor, summary = false) {
  const delta = cursor != null;
  const direction = delta ? 'ASCENDING' : 'DESCENDING';
  const structuredQuery = {
    from: [{ collectionId: 'messages' }],
    orderBy: [
      { field: { fieldPath: delta ? 'sequence' : 'createdAt' }, direction },
      { field: { fieldPath: '__name__' }, direction },
    ],
    limit: delta ? CHAT_WINDOW + 1 : CHAT_WINDOW,
  };
  if (delta) structuredQuery.startAt = { values: [{ integerValue: String(cursor) }], before: false };
  if (summary) structuredQuery.select = { fields: ['sequence', 'senderRole'].map(fieldPath => ({ fieldPath })) };
  return structuredQuery;
}

export function messagePage(rows, cursor, snapshotSequence, decode, keepChanges = false) {
  if (!Array.isArray(rows)) throw Error('Unexpected Firestore response');
  const hits = rows.flatMap(row => row.document ? [row.document] : []);
  const delta = cursor != null;
  const page = hits.slice(0, CHAT_WINDOW);
  const reset = delta && page.find(doc => doc.name.endsWith('/' + RESET_DOCUMENT));
  if (reset && !keepChanges) return { reset: true };
  const next = delta ? page.length ? Number(page.at(-1).fields?.sequence?.integerValue) : cursor : snapshotSequence;
  if (!validCursor(next) || (delta && page.length && next <= cursor)) throw Error('Missing Firestore query position');
  return {
    reset: !delta,
    ...(reset ? { resetAt: Number(reset.fields?.sequence?.integerValue) } : {}),
    cursor: next,
    hasMore: delta && hits.length > CHAT_WINDOW,
    messages: (delta ? page : page.reverse()).filter(doc => doc !== reset).map(decode),
  };
}

// A 404 after a lost write response is not definitive; the write can still
// commit. Leave the attachment for that retry rather than delete it on a guess.
export async function probeMessage(read) {
  try {
    const saved = await read();
    return saved ? { state: 'saved', saved } : { state: 'missing' };
  } catch {
    return { state: 'unknown' };
  }
}
