import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCloudSync, normalizeCloudRecord } from '../src/services/cloudSync.js';
import { prepareDemoImport } from '../src/domain/demoImport.js';

function harness() {
  const records = new Map(), pending = new Map();
  let user = { uid: 'user-a', email: 'a@qa.invalid' }, connected = true;
  const driver = {
    async transaction(id, update) { const next = update(structuredClone(records.get(id) || null)); records.set(id, next); return structuredClone(next); },
    async read(id) { return structuredClone(records.get(id) || null); },
    async readAll() { return structuredClone([...records.values()]); },
    subscribe(callback) { callback([...records.values()]); return () => {}; }
  };
  const drafts = { all: async () => structuredClone([...pending.values()]), put: async (d) => { pending.set(d.id, structuredClone(d)); }, delete: async (id) => { pending.delete(id); } };
  const sync = createCloudSync({ driver, drafts, getUser: () => user, online: () => connected });
  return { sync, driver, drafts, records, pending, setUser: (next) => { user = next; }, offline: () => { connected = false; }, online: () => { connected = true; } };
}
const experiment = () => ({ id: 'QA', code: 'QA', title: 'original', creatorId: 'user-a', creatorEmail: 'a@qa.invalid', units: { mass: 'g', mole: 'mol' }, stoichiometry: [], labRoom: 'old' });

test('cloud adapter creates and merges independent stale fields without replacing other data', async () => {
  const h = harness(); const first = await h.sync.save(experiment()); assert.equal(first.success, true);
  const base = first.data;
  await h.sync.save({ ...base, title: 'remote' }, { base, patch: { title: 'remote' } });
  const next = await h.sync.save({ ...base, labRoom: 'local' }, { base, patch: { labRoom: 'local' } });
  assert.equal(next.success, true); assert.equal(next.data.title, 'remote'); assert.equal(next.data.labRoom, 'local');
  assert.equal(h.pending.size, 0);
});
test('same-field conflict preserves durable draft and cloud choice does not write cloud', async () => {
  const h = harness(); const { data: base } = await h.sync.save(experiment());
  await h.sync.save({ ...base, title: 'remote' }, { base, patch: { title: 'remote' } });
  const local = await h.sync.save({ ...base, title: 'local' }, { base, patch: { title: 'local' } });
  assert.equal(local.success, false); assert.equal(h.pending.size, 1);
  const before = JSON.stringify(h.records.get('QA'));
  await h.sync.resolve(await h.sync.conflict('QA'), 'cloud');
  assert.equal(JSON.stringify(h.records.get('QA')), before); assert.equal(h.pending.size, 0);
});
test('explicit local choice writes chosen record; moving cloud and changing owner reject overwrite', async () => {
  const h = harness(); const { data: base } = await h.sync.save(experiment());
  await h.sync.save({ ...base, title: 'remote' }, { base, patch: { title: 'remote' } });
  await h.sync.save({ ...base, title: 'local' }, { base, patch: { title: 'local' } });
  const snapshot = await h.sync.conflict('QA');
  h.records.get('QA').labRoom = 'changed';
  await assert.rejects(h.sync.resolve(snapshot, 'local'));
  const refreshed = await h.sync.conflict('QA'); await h.sync.resolve(refreshed, 'local');
  assert.equal(h.records.get('QA').title, 'local');
  h.setUser({ uid: 'other' }); assert.equal((await h.sync.save(experiment())).success, false);
});
test('offline draft replay, trash and tombstone prevent stale resurrection', async () => {
  const h = harness(); const { data: base } = await h.sync.save(experiment());
  h.offline(); const pending = await h.sync.save({ ...base, title: 'queued' }, { base, patch: { title: 'queued' } });
  assert.equal(pending.pending, true); assert.equal(h.pending.size, 1);
  h.online(); await h.sync.retry(); assert.equal(h.records.get('QA').title, 'queued');
  const current = h.records.get('QA');
  assert.equal((await h.sync.purge(['QA'])).success, false);
  await h.sync.save({ ...current, inTrash: true }, { base: current, patch: { inTrash: true }, kind: 'trash' });
  assert.equal((await h.sync.save({ ...base, title: 'stale' }, { base, patch: { title: 'stale' } })).success, false);
  assert.equal((await h.sync.purge(['QA'])).success, true);
  assert.equal(h.records.get('QA')._deleted, true);
  assert.equal((await h.sync.save(experiment())).success, false);
});
test('legacy Firebase arrays, zero-duration timer and capture timestamps are preserved', () => {
  const loaded = normalizeCloudRecord({ ...experiment(), creatorId: null, reactionTimer: { totalSeconds: 7200, intervals: { a: { id: 'i', durationSeconds: 0, startTime: '2026-01-01T00:00:00Z', endTime: '2026-01-01T02:00:00Z' } } }, columnAndYield: { fractionGroups: { a: { id: 'g', fractionNumbers: { a: '4' } } }, fractions: [{ number: 4 }] } }, { uid: 'user-a', email: 'a@qa.invalid' });
  assert.equal(loaded.reactionTimer.totalSeconds, 0); assert.equal(loaded.creatorId, 'user-a');
  assert.deepEqual(loaded.columnAndYield.fractionGroups[0].fractionNumbers, [4]);
});
test('production JSON retains Firebase images; demo retains only references', () => {
  const source = { ...experiment(), tlcTimeline: [{ id: 't', images: { uv254: 'https://firebasestorage.googleapis.com/v0/b/test/o/test?alt=media' } }] };
  assert.equal(prepareDemoImport([source], { allowRemoteImages: true }).items[0].tlcTimeline[0].images.uv254, source.tlcTimeline[0].images.uv254);
  assert.equal(prepareDemoImport([source]).remoteAssetCount, 1);
});
test('main production build selects Firebase while demo build stays isolated', () => {
  const source = fs.readdirSync('dist/assets').filter((name) => name.endsWith('.js')).map((name) => fs.readFileSync('dist/assets/' + name, 'utf8')).join('\n');
  assert.match(source, /identitytoolkit|signInWithPassword/);
  assert.ok(!source.includes('researcher.a@demo.invalid'));
  const html = fs.readFileSync('dist/index.html', 'utf8');
  assert.ok(html.includes('https://*.firebasedatabase.app'));
  assert.ok(!html.includes('__MEDCHEM_'));
});

test('cloud subscriptions do not expose another UID or write on initial read', async () => {
  const h = harness(); h.records.set('QA', experiment()); h.records.set('OTHER', { ...experiment(), id: 'OTHER', creatorId: 'other', creatorEmail: 'other@qa.invalid' });
  let seen; const before = JSON.stringify([...h.records.values()]);
  const stop = h.sync.subscribe((list) => { seen = list; }, 'user-a', (error) => { throw error; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(seen.map((e) => e.id), ['QA']);
  assert.equal(JSON.stringify([...h.records.values()]), before); stop();
});
test('changed local draft requires a fresh conflict choice', async () => {
  const h = harness(); const { data: base } = await h.sync.save(experiment());
  await h.sync.save({ ...base, title: 'remote' }, { base, patch: { title: 'remote' } });
  await h.sync.save({ ...base, title: 'local' }, { base, patch: { title: 'local' } });
  const snapshot = await h.sync.conflict('QA');
  await h.sync.save({ ...base, title: 'newer local' }, { base, patch: { title: 'newer local' } });
  await assert.rejects(h.sync.resolve(snapshot, 'local'));
  assert.equal(h.records.get('QA').title, 'remote'); assert.equal(h.pending.size, 2);
});
test('old records follow the signed-in owner email even when their UID changed', () => {
  const user = { uid: 'firebase-uid', email: 'a@qa.invalid' };
  assert.equal(normalizeCloudRecord({ ...experiment(), creatorId: 'stu_old' }, user).creatorId, user.uid);
  assert.equal(normalizeCloudRecord({ ...experiment(), creatorId: 'old-firebase-uid' }, user).creatorId, user.uid);
  assert.equal(normalizeCloudRecord({ ...experiment(), creatorId: 'other-firebase-uid', creatorEmail: 'other@qa.invalid' }, user).creatorId, 'other-firebase-uid');
});
test('two tabs replaying the same durable mutation increment revision once', async () => {
  const h = harness(); const { data: base } = await h.sync.save(experiment());
  h.offline(); await h.sync.save({ ...base, title: 'queued' }, { base, patch: { title: 'queued' } }); h.online();
  const otherTab = createCloudSync({ driver: h.driver, drafts: h.drafts, getUser: () => ({ uid: 'user-a', email: 'a@qa.invalid' }), online: () => true });
  await Promise.all([h.sync.retry(), otherTab.retry()]);
  assert.equal(h.records.get('QA').title, 'queued'); assert.equal(h.records.get('QA').revision, 2);
});
test('same owner email restores old results without rewriting Firebase on subscription', async () => {
  const h = harness();
  const original = { ...experiment(), creatorId: 'old-account-id', creatorEmail: ' A@QA.INVALID ' };
  h.records.set('QA', original); const before = JSON.stringify(original); let seen;
  const stop = h.sync.subscribe((list) => { seen = list; }, 'user-a', (error) => { throw error; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(seen.length, 1); assert.equal(seen[0].creatorId, 'user-a');
  assert.equal(JSON.stringify(h.records.get('QA')), before); stop();
});
test('empty emails and matching researcher names never claim another account', () => {
  const raw = { ...experiment(), creatorId: 'other', creatorEmail: '', researcher: 'Same Name' };
  assert.equal(normalizeCloudRecord(raw, { uid: 'current', email: '', displayName: 'Same Name' }).creatorId, 'other');
  assert.equal(normalizeCloudRecord(raw, { uid: 'current', email: 'a@qa.invalid', displayName: 'Same Name' }).creatorId, 'other');
});
test('cloud results still render when browser draft storage is unavailable', async () => {
  const h = harness(); h.records.set('QA', experiment()); let seen, error;
  const blockedDrafts = { ...h.drafts, all: async () => { throw new Error('IndexedDB unavailable'); } };
  const sync = createCloudSync({ driver: h.driver, drafts: blockedDrafts, getUser: () => ({ uid: 'user-a', email: 'a@qa.invalid' }), online: () => false });
  const stop = sync.subscribe((list) => { seen = list; }, 'user-a', (e) => { error = e; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(seen.length, 1); assert.match(error.message, /bản nháp/); stop();
});
test('null or non-experiment nodes do not hide valid cloud records', async () => {
  const h = harness(); h.records.set('QA', experiment()); h.records.set('empty', null); h.records.set('metadata', { note: 'not an experiment' });
  let seen; const stop = h.sync.subscribe((list) => { seen = list; }, 'user-a', (error) => { throw error; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(seen.map((e) => e.id), ['QA']); stop();
});

test('a browser draft read that never settles cannot hide cloud results', async () => {
  const h = harness(); h.records.set('QA', experiment()); let seen, warning;
  const sync = createCloudSync({ driver: h.driver, drafts: { ...h.drafts, all: () => new Promise(() => {}) }, getUser: () => ({ uid: 'user-a', email: 'a@qa.invalid' }), online: () => false, draftReadTimeoutMs: 5 });
  const delivered = new Promise((resolve) => {
    seen = sync.subscribe((rows, mode, details) => { assert.equal(details.cloudLoaded, true); resolve(rows); }, 'user-a', (error) => { warning = error; });
  });
  const rows = await delivered;
  assert.equal(rows.length, 1); assert.match(warning.message, /bản nháp/); assert.equal(h.pending.size, 0); seen();
});

test('loading remains distinct from empty, times out, and recovers on a late cloud response', async () => {
  const h = harness(); let next, stop, timeout; const states = [];
  const driver = { ...h.driver, subscribe(callback) { next = callback; return () => {}; } };
  const sync = createCloudSync({ driver, drafts: h.drafts, getUser: () => ({ uid: 'user-a' }), online: () => false, loadTimeoutMs: 5 });
  const failed = new Promise((resolve) => {
    stop = sync.subscribe((rows, mode, details) => states.push(details.cloudLoaded), 'user-a', (error) => { timeout = error; resolve(); });
  });
  await failed; assert.match(timeout.message, /Chưa nhận/); assert.ok(states.every((ready) => !ready));
  next([experiment()]); await new Promise((resolve) => setTimeout(resolve, 0)); assert.equal(states.at(-1), true); stop();
});

test('rapid concurrent keystrokes on Web serialize and coalesce without false self-conflict', async () => {
  const records = new Map(), pending = new Map();
  const user = { uid: 'user-a', email: 'a@qa.invalid' };
  let txCount = 0;
  const driver = {
    async transaction(id, update) {
      txCount++;
      const before = structuredClone(records.get(id) || null);
      await new Promise((r) => setTimeout(r, 15));
      const next = update(structuredClone(records.get(id) || before));
      records.set(id, next);
      return structuredClone(next);
    },
    async read(id) { return structuredClone(records.get(id) || null); },
    async readAll() { return structuredClone([...records.values()]); },
    subscribe(cb) { cb([...records.values()]); return () => {}; }
  };
  const drafts = {
    all: async () => structuredClone([...pending.values()]),
    put: async (d) => { pending.set(d.id, structuredClone(d)); },
    delete: async (id) => { pending.delete(id); }
  };
  const sync = createCloudSync({ driver, drafts, getUser: () => user, online: () => true });
  const { data: v0 } = await sync.save(experiment());
  const v1 = { ...v0, title: 'A' };
  const v2 = { ...v1, title: 'AB' };
  const v3 = { ...v2, title: 'ABC', labRoom: 'P202' };
  const v4 = { ...v3, title: 'ABCD', labRoom: 'P202' };

  const results = await Promise.all([
    sync.save(v1, { base: v0, patch: { title: 'A' } }),
    sync.save(v2, { base: v1, patch: { title: 'AB' } }),
    sync.save(v3, { base: v2, patch: { title: 'ABC', labRoom: 'P202' } }),
    sync.save(v4, { base: v3, patch: { title: 'ABCD' } })
  ]);

  assert.ok(results.every((r) => r.success && !r.pending));
  assert.equal(pending.size, 0);
  assert.equal(records.get('QA').title, 'ABCD');
  assert.equal(records.get('QA').labRoom, 'P202');
  // 1 initial create + 1 first keystroke + 1 coalesced batch for remaining keystrokes = 3 transactions instead of 5
  assert.equal(txCount, 3);
});

test('previously stuck false-conflict drafts auto-heal on retry/pull while real conflicts stay protected', async () => {
  const h = harness();
  const { data: v0 } = await h.sync.save(experiment());
  const { data: v1 } = await h.sync.save({ ...v0, title: 'A' }, { base: v0, patch: { title: 'A' } });

  // Simulate two drafts that were falsely marked conflicted during an earlier race when v1 was still settling
  await h.drafts.put({
    id: 'stuck-1',
    experimentId: 'QA',
    creatorId: 'user-a',
    base: v1,
    patch: { title: 'AB' },
    experiment: { ...v1, title: 'AB' },
    kind: 'edit',
    sequence: 1001,
    conflict: 'Xung đột tại title. Bản nháp được giữ trên máy.'
  });
  await h.drafts.put({
    id: 'stuck-2',
    experimentId: 'QA',
    creatorId: 'user-a',
    base: { ...v1, title: 'AB' },
    patch: { title: 'ABC' },
    experiment: { ...v1, title: 'ABC' },
    kind: 'edit',
    sequence: 1002,
    conflict: 'Xung đột tại title. Bản nháp được giữ trên máy.'
  });

  await h.sync.pull();
  assert.equal(h.pending.size, 0);
  assert.equal(h.records.get('QA').title, 'ABC');
});

test('transient Safari/fetch network failures queue as pending instead of false conflict', async () => {
  const h = harness();
  const { data: base } = await h.sync.save(experiment());
  let failNetwork = true;
  const flakyDriver = {
    ...h.driver,
    async transaction(id, update) {
      if (failNetwork) throw new TypeError('Load failed');
      return h.driver.transaction(id, update);
    }
  };
  const sync = createCloudSync({ driver: flakyDriver, drafts: h.drafts, getUser: () => ({ uid: 'user-a', email: 'a@qa.invalid' }), online: () => true });
  const res = await sync.save({ ...base, title: 'from-web' }, { base, patch: { title: 'from-web' } });
  assert.equal(res.success, true);
  assert.equal(res.pending, true);
  assert.equal([...h.pending.values()][0].conflict, undefined);

  failNetwork = false;
  await sync.pull();
  assert.equal(h.pending.size, 0);
  assert.equal(h.records.get('QA').title, 'from-web');
});

test('editing a legacy-linked experiment on Web preserves legacy creatorId so Phone stays synced', async () => {
  const h = harness();
  h.records.set('QA', { ...experiment(), creatorId: 'stu_phone_old', creatorEmail: 'phone@lab.local', researcher: 'Harry Nguyen', revision: 1 });
  const webUser = { uid: 'stu_web_new', email: 'web@gmail.com', displayName: 'Harry Nguyen', isLocal: true, legacyOwnerIds: ['stu_phone_old'] };
  h.setUser(webUser);
  const loaded = normalizeCloudRecord(h.records.get('QA'), webUser);
  const saved = await h.sync.save({ ...loaded, title: 'Updated on Web' }, { base: loaded, patch: { title: 'Updated on Web' } });
  assert.equal(saved.success, true);
  assert.equal(h.records.get('QA').title, 'Updated on Web');
  assert.equal(h.records.get('QA').creatorId, 'stu_phone_old');
});

function firebaseRtdbRoundtrip(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    const mapped = val.map(firebaseRtdbRoundtrip).filter((x) => x !== null);
    return mapped.length ? mapped : null;
  }
  if (typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      const child = firebaseRtdbRoundtrip(val[k]);
      if (child !== null) out[k] = child;
    }
    return Object.keys(out).length ? out : null;
  }
  return val;
}

test('single-device typing and backspacing across tables never false-conflicts under Firebase RTDB key sorting and null/empty-array stripping', async () => {
  const db = new Map(), pending = new Map();
  const user = { uid: 'u1', email: 'u1@test.com' };
  const driver = {
    async transaction(id, updater) {
      const current = structuredClone(db.get(id) ?? null);
      const next = updater(current);
      const stored = firebaseRtdbRoundtrip(next);
      db.set(id, stored);
      return structuredClone(stored);
    },
    async read(id) { return structuredClone(db.get(id) ?? null); },
    async readAll() { return structuredClone([...db.values()]); },
    subscribe(cb) { cb([...db.values()]); return () => {}; }
  };
  const drafts = {
    all: async () => structuredClone([...pending.values()]),
    put: async (d) => { pending.set(d.id, structuredClone(d)); },
    delete: async (id) => { pending.delete(id); }
  };
  const sync = createCloudSync({ driver, drafts, getUser: () => user, online: () => true, saveDebounceMs: 10 });

  const { deriveExperiment, changedFields } = await import('../src/domain/experiment.js');
  let state = deriveExperiment({
    id: 'EXP-RTDB',
    code: 'SYN-RTDB',
    title: 'Phản ứng Pechmann',
    creatorId: 'u1',
    creatorEmail: 'u1@test.com',
    units: { mass: 'g', mole: 'mol' },
    stoichiometry: [
      { id: 'r1', type: 'starting_material', name: 'Resorcinol', mw: '110.11', purity: '99', actualMass: '1.25', isLimiting: true, notes: '' },
      { id: 'r2', type: 'reagent', name: 'Ethyl acetoacetate', mw: '130.14', purity: '98', actualMass: '1.50', isLimiting: false, notes: '' }
    ],
    tlcTimeline: [{ id: 'p1', images: { uv254: 'data:image/png;base64,AA==', uv365: null, reagent: null }, spots: [] }],
    workup: { crudeTubes: [{ id: 'ct1', label: 'Ống 1', tareMass: '10.0000', grossMass: '11.2500' }] },
    columnAndYield: {
      fractions: [{ number: 1, spotPattern: 'product', group: null }],
      fractionGroups: [],
      fractionTlcPlates: [],
      eppendorfYield: { tubes: [{ id: 't1', label: 'Ống 1', tag: 'spc', tareMass: '1.0000', grossMass: '1.5000' }], fractionTlcImages: [] }
    }
  });

  const created = await sync.save(state);
  assert.equal(created.success, true);

  // Simulate backspacing ("gỡ") actualMass character by character: "1.25" -> "1.2" -> "1." -> "1" -> "" -> "0.85"
  for (const val of ['1.2', '1.', '1', '', '0', '0.', '0.8', '0.85']) {
    const nextStoich = state.stoichiometry.map((r, idx) => (idx === 0 ? { ...r, actualMass: val } : r));
    const nextState = deriveExperiment({ ...state, stoichiometry: nextStoich, revision: (state.revision || 0) + 1 });
    const patch = changedFields(state, nextState);
    const res = await sync.save(nextState, { base: state, patch });
    assert.equal(res.success, true, `Failed on actualMass="${val}": ${res.error?.message}`);
    state = nextState;
  }

  // Simulate removing ("gỡ") TLC image and deleting last TLC plate
  const noImgState = deriveExperiment({
    ...state,
    tlcTimeline: [{ ...state.tlcTimeline[0], images: { uv254: null, uv365: null, reagent: null } }],
    revision: (state.revision || 0) + 1
  });
  const resImg = await sync.save(noImgState, { base: state, patch: changedFields(state, noImgState) });
  assert.equal(resImg.success, true);
  state = noImgState;

  const emptyTlcState = deriveExperiment({ ...state, tlcTimeline: [], revision: (state.revision || 0) + 1 });
  const resEmptyTlc = await sync.save(emptyTlcState, { allowedDeletes: ['p1'], base: state, patch: changedFields(state, emptyTlcState) });
  assert.equal(resEmptyTlc.success, true);

  assert.equal(pending.size, 0);
  assert.equal(db.get('EXP-RTDB').stoichiometry[0].actualMass, '0.85');
  assert.equal(db.get('EXP-RTDB').tlcTimeline, undefined);
});

test('same tab clientId never triggers a self-conflict while a different device clientId still detects real same-field conflict', async () => {
  const db = new Map(), pendingA = new Map(), pendingB = new Map();
  const user = { uid: 'user-a', email: 'a@qa.invalid' };
  const driver = {
    async transaction(id, updater) {
      const next = updater(structuredClone(db.get(id) ?? null));
      const stored = firebaseRtdbRoundtrip(next);
      db.set(id, stored);
      return structuredClone(stored);
    },
    async read(id) { return structuredClone(db.get(id) ?? null); },
    async readAll() { return structuredClone([...db.values()]); },
    subscribe(cb) { cb([...db.values()]); return () => {}; }
  };
  const makeDrafts = (map) => ({
    all: async () => structuredClone([...map.values()]),
    put: async (d) => { map.set(d.id, structuredClone(d)); },
    delete: async (id) => { map.delete(id); }
  });
  const webTab = createCloudSync({ driver, drafts: makeDrafts(pendingA), getUser: () => user, online: () => true, clientId: 'tab_web' });
  const phoneTab = createCloudSync({ driver, drafts: makeDrafts(pendingB), getUser: () => user, online: () => true, clientId: 'tab_phone' });

  const { data: v0 } = await webTab.save(experiment());
  await webTab.save({ ...v0, title: 'Web edit 1' }, { base: v0, patch: { title: 'Web edit 1' } });
  // Even if Web sends another edit referencing an older base v0 while Web itself was the last writer, zero self-conflict occurs:
  const selfEdit = await webTab.save({ ...v0, title: 'Web edit 2' }, { base: v0, patch: { title: 'Web edit 2' } });
  assert.equal(selfEdit.success, true);
  assert.equal(db.get('QA').title, 'Web edit 2');

  // Phone with stale base v0 editing a DIFFERENT field (`labRoom`) merges cleanly without conflict:
  const phoneDifferentField = await phoneTab.save({ ...v0, labRoom: 'Phone Lab' }, { base: v0, patch: { labRoom: 'Phone Lab' } });
  assert.equal(phoneDifferentField.success, true);
  assert.equal(db.get('QA').title, 'Web edit 2');
  assert.equal(db.get('QA').labRoom, 'Phone Lab');

  // Phone with stale base v0 editing the EXACT SAME field (`title`) as Web detects the real two-device conflict:
  const phoneSameField = await phoneTab.save({ ...v0, title: 'Phone conflicting title' }, { base: v0, patch: { title: 'Phone conflicting title' } });
  assert.equal(phoneSameField.success, false);
  assert.equal(pendingB.size, 1);
});

test('summary and unconfirmed TLC removal never enter the write queue', async () => {
  const h = harness();
  const {data: base} = await h.sync.save({...experiment(), tlcTimeline:[{id:'old'}]});
  for (const fields of [{_summaryOnly:true}, {_cachedTlcCount:1}, {tlcTimeline:[]}]) {
    assert.equal((await h.sync.save({...base,...fields}, {base})).success, false);
  }
  assert.equal(h.pending.size, 0);
  assert.equal(h.records.get('QA').tlcTimeline.length, 1);
});

test('parallel TLC additions survive stale deletion and conflicting edits', async () => {
  const h = harness();
  const {data:base} = await h.sync.save({...experiment(),tlcTimeline:[{id:'old'}]});
  const save = (tlcTimeline, allowedDeletes) => h.sync.save({...base,tlcTimeline}, {base,allowedDeletes});
  await save([...base.tlcTimeline,{id:'a',images:{uv254:'photo'}}]);
  const both = await save([...base.tlcTimeline,{id:'b'}]);
  assert.deepEqual(both.data.tlcTimeline.map(p=>p.id), ['old','a','b']);
  assert.equal((await save([{id:'old',notes:'remote'}])).success,true);
  assert.equal((await save([{id:'old',notes:'local'}])).success,false);
  await h.sync.resolve(await h.sync.conflict('QA'),'local');
  const latest = h.records.get('QA');
  assert.equal(latest.tlcTimeline[0].notes,'local');
  assert.equal(latest.tlcTimeline[1].images.uv254,'photo');
  assert.equal((await save([],['old'])).success,false);
  assert.equal(h.records.get('QA').tlcTimeline.length,3);
});

test('stale forms cannot replace changed nested lists', async () => {
  const {rebaseForm} = await import('../src/domain/protectRecords.js');
  for (const key of ['stoichiometry','samples','reportProducts','checkpoints','intervals','fractionGroups','fractionTlcPlates','workupSteps']) {
    const base = {section:{[key]:[{id:'1'}]}};
    assert.throws(()=>rebaseForm(base,{section:{[key]:[{id:'2'}]}},{section:{[key]:[]}}), /Xung đột/);
  }
});

test('offline TLC replay preserves a second device photo and both plates', async () => {
  const h = harness();
  const {data:base} = await h.sync.save(experiment());
  h.offline();
  await h.sync.save({...base,tlcTimeline:[{id:'local',minute:30}]},{base});
  h.records.set('QA',{...base,tlcTimeline:[{id:'remote',minute:10,images:{uv365:'photo'}}]});
  h.online();
  await h.sync.retry();
  const plates = h.records.get('QA').tlcTimeline;
  assert.deepEqual(plates.map(p=>p.id), ['remote','local']);
  assert.equal(plates[0].images.uv365,'photo');
  assert.equal(h.pending.size,0);
});

test('debounce never collapses parallel TLC appends from the same tab', async () => {
  const {driver,drafts} = harness();
  const sync = createCloudSync({driver,drafts,getUser:()=>({uid:'user-a',email:'a@qa.invalid'}),online:()=>true,clientId:'tab',saveDebounceMs:5});
  const {data:base} = await sync.save(experiment());
  const results = await Promise.all(['a','b'].map(id=>sync.save({...base,tlcTimeline:[{id}]},{base})));
  assert.ok(results.every(r=>r.success));
  assert.deepEqual((await driver.read('QA')).tlcTimeline.map(p=>p.id),['a','b']);
});
