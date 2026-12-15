// Compare the visible message payload, not object identity from JSON parsing.
export function sameChatMessages(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, index) => {
    const next = b[index];
    return next && item.id === next.id && item.type === next.type &&
      item.text === next.text && item.createdAt === next.createdAt &&
      item.senderRole === next.senderRole && item.imageUrl === next.imageUrl &&
      item.hasImage === next.hasImage && item.revision === next.revision && item.sortAt === next.sortAt;
  });
}

export function mergeChatPage(current, { messages, reset = false }, limit = 50) {
  if (!reset && messages.length === 0) return current;
  const records = new Map(reset ? [] : current.map(message => [message.id, message]));
  for (const message of messages) {
    const previous = records.get(message.id);
    if (!previous || (message.revision ?? 0) >= (previous.revision ?? 0)) records.set(message.id, message);
  }
  const next = [...records.values()].sort((a, b) =>
    (a.sortAt || '').localeCompare(b.sortAt || '') || a.id.localeCompare(b.id)
  ).slice(-limit);
  return sameChatMessages(current, next) ? current : next;
}
