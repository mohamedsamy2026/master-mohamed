export function safeErrorCode(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'timeout';
  if (error instanceof TypeError) return 'transport';
  return 'operation_failed';
}

export function logFailure(event, error) {
  // Only use fixed event labels. Provider error messages can contain URLs,
  // credentials, private identifiers and content.
  console.error(event, safeErrorCode(error));
}

export async function edgeGate(db, actorId, operation) {
  const { data, error } = await db.rpc('edge_request_gate', { p_actor: actorId, p_operation: operation });
  if (error || ![200, 403, 429].includes(data?.status)) throw new Error('request gate unavailable');
  return data;
}
