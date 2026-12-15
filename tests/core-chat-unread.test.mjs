import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChatActivity, markChatMessagesRead, readChatReceipt, soundChatMessage } from '../src/utils/chatUnread.js';
import { messagePage, messageQuery } from '../supabase/functions/_shared/chatSync.mjs';

const incoming = revision => ({ id: `master-${revision}`, senderRole: 'master', revision });
const outgoing = revision => ({ id: `student-${revision}`, senderRole: 'student', revision });
const page = (cursor, messages = [], extras = {}) => ({ cursor, messages, hasMore: false, ...extras });
const empty = () => readChatReceipt(null, 'student:a');

test('unread survives reload and excludes own messages, replay and the initial sound', () => {
  const first = applyChatActivity(empty(), null, page(2, [incoming(1), outgoing(2)]));
  assert.equal(first.arrived, false);
  const storage = { getItem: key => key === 'student:a' ? JSON.stringify(first.state) : null };
  assert.deepEqual(readChatReceipt(storage, 'student:b').unread, {});
  const later = applyChatActivity(readChatReceipt(storage, 'student:a'), null, page(4, [outgoing(3), incoming(4)]));
  assert.deepEqual(later.state.unread, { 'master-1': 1, 'master-4': 4 });
  assert.equal(later.arrived, true);
  assert.equal(applyChatActivity(later.state, null, page(4, [incoming(4)])).arrived, false);
});

test('visible receipts only clear the observed messages, including a snapshot ahead of the delta', () => {
  const initial = applyChatActivity(empty(), null, page(2, [incoming(1), incoming(2)])).state;
  const read = markChatMessagesRead(initial, null, [incoming(2), incoming(4)]);
  assert.deepEqual(read.state.unread, { 'master-1': 1 });
  const result = applyChatActivity(read.state, null, page(4, [incoming(4)]));
  assert.deepEqual(result.state.unread, { 'master-1': 1 });
  assert.equal(result.arrived, false);
  assert.deepEqual(result.state.seenAhead, {});
});

test('deletion rebuilds all unread pages, preserving retained unread and visible receipts', () => {
  const first = applyChatActivity(empty(), null, page(60, Array.from({ length: 60 }, (_, i) => incoming(i + 1))));
  const deletion = applyChatActivity(first.state, null, page(61, [], { resetAt: 61 }));
  assert.equal(deletion.scan.cursor, 0);
  const partial = applyChatActivity(deletion.state, deletion.scan, page(61, [incoming(2), incoming(3)], { resetAt: 61, hasMore: true }));
  const read = markChatMessagesRead(partial.state, partial.scan, [incoming(3)]);
  const rebuilt = applyChatActivity(read.state, read.scan, page(63, [outgoing(62), incoming(63)]));
  assert.deepEqual(rebuilt.state.unread, { 'master-2': 2, 'master-63': 63 });
  assert.equal(rebuilt.arrived, true);
});

test('closed Firestore pages use the delta index and preserve deletion markers without message bodies', () => {
  assert.deepEqual(messageQuery(20, true).select.fields.map(field => field.fieldPath), ['sequence', 'senderRole']);
  assert.equal(messageQuery(20, true).orderBy[0].field.fieldPath, 'sequence');
  const doc = (id, n) => ({ document: { name: `messages/${id}`, fields: { sequence: { integerValue: String(n) } } } });
  const update = messagePage([doc('__reset', 21), doc('new', 22)], 20, null, item => item.name, true);
  assert.deepEqual(update, { reset: false, resetAt: 21, cursor: 22, hasMore: false, messages: ['messages/new'] });
});

test('a suspended or failing audio context cannot block the conversation', () => {
  let requested = 0;
  const createOscillator = () => { requested++; throw Error('fixture audio unavailable'); };
  assert.doesNotThrow(() => soundChatMessage({ state: 'suspended', createOscillator }));
  assert.equal(requested, 0);
  assert.doesNotThrow(() => soundChatMessage({ state: 'running', createOscillator }));
  assert.equal(requested, 1);
});
