import assert from "node:assert/strict";
import test from "node:test";
import { chatPollDelay, coordinateChatPoll } from "../src/utils/chatPolling.js";

test("active chat retains three-second polling and unattended chat backs off", () => {
  assert.equal(chatPollDelay(true, 0), 3000);
  assert.equal(chatPollDelay(true, 180_000), 24_000);
  assert.equal(chatPollDelay(false, 180_000), 90_000);
});

test("a shared browser lock coalesces simultaneous polling and allows takeover after closure", async () => {
  let held = false;
  let now = 100_000;
  let sent = 0;
  let release;
  const cache = new Map();
  const locks = { async request(_, options, callback) {
    assert.equal(options.ifAvailable, true);
    if (held) return callback(null);
    held = true;
    try { return await callback({}); }
    finally { held = false; }
  } };
  const poll = fetchPage => coordinateChatPoll({ locks, key: "fixture",
    storage: { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) },
    interval: 3000, now: () => now,
  }, fetchPage);
  const run = poll(async () => {
    sent++;
    await new Promise(resolve => { release = resolve; });
    return { cursor: 1 };
  });
  assert.equal(await poll(() => { sent++; }), null);
  release();
  await run;
  assert.equal(await poll(() => { sent++; }), null);
  now += 3000;
  assert.deepEqual(await poll(async () => { sent++; return { cursor: 2 }; }), { cursor: 2 });
  assert.equal(sent, 2);
});
