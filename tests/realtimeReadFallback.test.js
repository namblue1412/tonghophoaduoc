import test from 'node:test';
import assert from 'node:assert/strict';
import { subscribeWithReadFallback } from '../src/services/realtimeReadFallback.js';

test('stalled realtime connection falls back to a read, then accepts live updates', async () => {
  let next, reads = 0; const seen = [];
  const received = new Promise((resolve) => {
    const stop = subscribeWithReadFallback({
      subscribe(callback) { next = callback; return () => {}; },
      read: async () => { reads++; return ['snapshot']; },
      callback: (rows) => { seen.push(rows); resolve(stop); }, delayMs: 5
    });
  });
  const stop = await received;
  next(['live']); assert.deepEqual(seen, [['snapshot'], ['live']]); assert.equal(reads, 1); stop();
});
test('a late fallback cannot overwrite a live snapshot or deliver after unsubscribe', async () => {
  let next, resolveRead, started; const seen = [];
  const reading = new Promise((resolve) => { started = resolve; });
  const stop = subscribeWithReadFallback({
    subscribe(callback) { next = callback; return () => {}; },
    read: () => { started(); return new Promise((resolve) => { resolveRead = resolve; }); },
    callback: (rows) => seen.push(rows), delayMs: 5
  });
  await reading; next(['newer']); resolveRead(['older']); await Promise.resolve();
  assert.deepEqual(seen, [['newer']]); stop(); next(['after-stop']); assert.equal(seen.length, 1);
});
test('working realtime does not make an extra HTTP read', async () => {
  let reads = 0;
  const stop = subscribeWithReadFallback({
    subscribe(callback) { callback(['live']); return () => {}; },
    read: async () => { reads++; return []; }, callback() {}, delayMs: 5
  });
  await new Promise((resolve) => setTimeout(resolve, 10)); assert.equal(reads, 0); stop();
});
test('stalled mobile socket keeps polling new Web updates and supports immediate manual refresh', async () => {
  let step = 0;
  const seen = [];
  const stop = subscribeWithReadFallback({
    subscribe() { return () => {}; },
    read: async () => [`v${++step}`],
    callback: (rows) => seen.push(rows),
    delayMs: 5,
    pollMs: 12,
    listenResumeEvents: false
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(seen.length >= 2, 'should poll subsequent updates when WebSocket never connects');
  await stop.refresh();
  assert.equal(seen.at(-1)[0], `v${step}`);
  stop();
});
