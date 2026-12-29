import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SECTION_DEFAULTS,
  MAIN_STAGE_SECTION_KEYS,
  SUB_SECTION_KEYS,
  getCollapseStorageKey,
  getPersistedCollapseValue,
  readCollapseState,
  resetCollapseCacheForTests,
  setManyPersistedCollapseValues,
  setPersistedCollapseValue
} from '../src/hooks/usePersistedCollapse.js';
import {
  sortReactionTlcNewestFirst,
  sortFractionTlcNewestFirst,
  sortFractionGroupsNewestFirst
} from '../src/domain/tlcSort.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, val) {
      store.set(key, String(val));
    },
    removeItem(key) {
      store.delete(key);
    }
  };
}

test('persisted collapse keeps collapsed state across reloads and isolates per experiment', () => {
  const storage = createMemoryStorage();
  resetCollapseCacheForTests();

  // Default states before user touches anything
  for (const key of MAIN_STAGE_SECTION_KEYS) {
    assert.equal(getPersistedCollapseValue('EXP-001', key, undefined, storage), true);
  }
  for (const key of SUB_SECTION_KEYS) {
    assert.equal(getPersistedCollapseValue('EXP-001', key, undefined, storage), true);
  }
  assert.equal(getPersistedCollapseValue('EXP-001', 'medchemTools', undefined, storage), false);
  assert.equal(getPersistedCollapseValue('EXP-001', 'productPurity', undefined, storage), false);

  // User collapses Apparatus, TLC, and Stoichiometry Medium sub-section, and opens MedChemTools
  setPersistedCollapseValue('EXP-001', 'apparatus', false, storage);
  setPersistedCollapseValue('EXP-001', 'tlc', false, storage);
  setPersistedCollapseValue('EXP-001', 'stoichiometry.medium', false, storage);
  setPersistedCollapseValue('EXP-001', 'medchemTools', true, storage);

  // Simulate full browser reload (clear memory cache, read straight from storage)
  resetCollapseCacheForTests();
  assert.equal(getPersistedCollapseValue('EXP-001', 'apparatus', undefined, storage), false);
  assert.equal(getPersistedCollapseValue('EXP-001', 'tlc', undefined, storage), false);
  assert.equal(getPersistedCollapseValue('EXP-001', 'stoichiometry.medium', undefined, storage), false);
  assert.equal(getPersistedCollapseValue('EXP-001', 'medchemTools', undefined, storage), true);
  assert.equal(getPersistedCollapseValue('EXP-001', 'stoichiometry', undefined, storage), true);

  // Another experiment EXP-002 keeps independent defaults
  assert.equal(getPersistedCollapseValue('EXP-002', 'apparatus', undefined, storage), true);
  assert.equal(getPersistedCollapseValue('EXP-002', 'tlc', undefined, storage), true);
  assert.equal(getPersistedCollapseValue('EXP-002', 'medchemTools', undefined, storage), false);
});

test('bulk collapse and expand persist cleanly and recover from malformed storage JSON', () => {
  const storage = createMemoryStorage();
  storage.setItem(getCollapseStorageKey('EXP-BULK'), '{not-valid-json');
  assert.deepEqual(readCollapseState('EXP-BULK', storage), {});
  assert.equal(
    getPersistedCollapseValue('EXP-BULK', 'column', ALL_SECTION_DEFAULTS.column, storage),
    true
  );

  // Collapse all main sections
  const collapsePatch = Object.fromEntries(MAIN_STAGE_SECTION_KEYS.map((k) => [k, false]));
  setManyPersistedCollapseValues('EXP-BULK', collapsePatch, storage);
  for (const key of MAIN_STAGE_SECTION_KEYS) {
    assert.equal(getPersistedCollapseValue('EXP-BULK', key, undefined, storage), false);
  }

  // Expand all main + sub-sections
  const expandPatch = Object.fromEntries(
    [...MAIN_STAGE_SECTION_KEYS, ...SUB_SECTION_KEYS].map((k) => [k, true])
  );
  setManyPersistedCollapseValues('EXP-BULK', expandPatch, storage);
  for (const key of [...MAIN_STAGE_SECTION_KEYS, ...SUB_SECTION_KEYS]) {
    assert.equal(getPersistedCollapseValue('EXP-BULK', key, undefined, storage), true);
  }
});

test('sortReactionTlcNewestFirst orders reaction TLC plates newest to oldest without mutating source', () => {
  const original = [
    { id: 'tlc-1790000001000-aaaa', minute: 0, timestamp: '2026-09-25T08:00:00.000Z', eluent: '3:1' },
    { id: 'tlc-1790000002000-bbbb', minute: 30, timestamp: '2026-09-25T08:30:00.000Z', eluent: '3:1' },
    { id: 'tlc-1790000003000-cccc', minute: 90, timestamp: '2026-09-25T09:30:00.000Z', eluent: '3:1' }
  ];
  const snapshot = structuredClone(original);

  const sorted = sortReactionTlcNewestFirst(original);
  assert.deepEqual(
    sorted.map((p) => p.id),
    ['tlc-1790000003000-cccc', 'tlc-1790000002000-bbbb', 'tlc-1790000001000-aaaa']
  );
  // Original array must stay completely untouched for Firebase & ExperimentReport
  assert.deepEqual(original, snapshot);
});

test('sortReactionTlcNewestFirst handles legacy plates without timestamp and RTDB object maps', () => {
  const legacyMap = {
    0: { id: 'legacy-a', minute: '15' },
    1: { id: 'legacy-b', minute: '45,5' },
    2: { id: 'legacy-c', minute: 120 }
  };
  const sortedLegacy = sortReactionTlcNewestFirst(legacyMap);
  assert.deepEqual(
    sortedLegacy.map((p) => p.id),
    ['legacy-c', 'legacy-b', 'legacy-a']
  );
});

test('sortFractionTlcNewestFirst displays newest plate first while preserving original Bản #N labels and fallback IDs', () => {
  const plates = [
    { spottedFractions: 'F1-F5', timestamp: '2026-09-26T08:00:00.000Z' },
    { name: 'Bản #2', spottedFractions: 'F6-F10', timestamp: '2026-09-26T08:25:00.000Z' },
    { spottedFractions: 'F11-F15', timestamp: '2026-09-26T08:50:00.000Z' }
  ];
  const snapshot = structuredClone(plates);

  const sortedEntries = sortFractionTlcNewestFirst(plates);
  assert.deepEqual(
    sortedEntries.map((e) => ({
      displayName: e.displayName,
      plateId: e.plateId,
      spotted: e.plate.spottedFractions,
      originalIndex: e.originalIndex
    })),
    [
      { displayName: 'Bản #3', plateId: 'frac-tlc-3', spotted: 'F11-F15', originalIndex: 2 },
      { displayName: 'Bản #2', plateId: 'frac-tlc-2', spotted: 'F6-F10', originalIndex: 1 },
      { displayName: 'Bản #1', plateId: 'frac-tlc-1', spotted: 'F1-F5', originalIndex: 0 }
    ]
  );
  assert.deepEqual(plates, snapshot);
});

test('sortFractionGroupsNewestFirst puts newest pooled group or freshly updated pooled TLC first', () => {
  const groups = [
    { id: 'group-1790000100000', name: 'Nhóm F1-F3', tlc: null },
    { id: 'group-1790000200000', name: 'Nhóm F4-F8', tlc: null }
  ];

  // Newly created group appears first
  assert.deepEqual(
    sortFractionGroupsNewestFirst(groups).map((g) => g.name),
    ['Nhóm F4-F8', 'Nhóm F1-F3']
  );

  // When an older group gets a fresh Pooled TLC photo, its newer TLC timestamp brings it to the top
  const withUpdatedTlc = [
    {
      ...groups[0],
      tlc: { timestamp: '2026-12-29T08:00:00.000Z', purityVerdict: 'pure' }
    },
    groups[1]
  ];
  assert.deepEqual(
    sortFractionGroupsNewestFirst(withUpdatedTlc).map((g) => g.name),
    ['Nhóm F1-F3', 'Nhóm F4-F8']
  );
});
