import { useCallback, useSyncExternalStore } from 'react';

export const COLLAPSE_STORAGE_PREFIX = 'medchem_ui_collapsed_v1';

export const ALL_SECTION_DEFAULTS = Object.freeze({
  // 6 Main workflow modules
  apparatus: true,
  stoichiometry: true,
  timer: true,
  tlc: true,
  workup: true,
  column: true,

  // Section 1: Stoichiometry sub-sections
  'stoichiometry.target': true,
  'stoichiometry.reactants': true,
  'stoichiometry.medium': true,
  'stoichiometry.solvent': true,

  // Section 2: Reaction Timer sub-sections
  'timer.history': true,

  // Section 4: Workup sub-sections
  'workup.procedure': true,
  'workup.crudeWeighing': true,

  // Section 5: Column & Eppendorf Yield sub-sections
  'column.params': true,
  'column.rack': true,
  'column.fractionTlc': true,
  'column.pooling': true,
  'column.eppendorf': true,

  // Optional advanced sections
  samples: true,
  medchemTools: false,
  productPurity: false
});

export const MAIN_STAGE_SECTION_KEYS = Object.freeze([
  'apparatus',
  'stoichiometry',
  'timer',
  'tlc',
  'workup',
  'column'
]);

export const SUB_SECTION_KEYS = Object.freeze([
  'stoichiometry.target',
  'stoichiometry.reactants',
  'stoichiometry.medium',
  'stoichiometry.solvent',
  'timer.history',
  'workup.procedure',
  'workup.crudeWeighing',
  'column.params',
  'column.rack',
  'column.fractionTlc',
  'column.pooling',
  'column.eppendorf'
]);

const OPTIONAL_SECTION_KEYS = Object.freeze(['medchemTools', 'productPurity']);

const memoryCache = new Map();
const listeners = new Set();
let storageListenerAttached = false;

function resolveStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

export function normalizeCollapseScope(scopeId) {
  const cleaned = String(scopeId || '').trim();
  return cleaned || 'default';
}

export function getCollapseStorageKey(scopeId) {
  return `${COLLAPSE_STORAGE_PREFIX}:${normalizeCollapseScope(scopeId)}`;
}

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore individual listener errors so remaining subscribers still update
    }
  }
}

function ensureWindowStorageListener() {
  if (storageListenerAttached || typeof window === 'undefined' || !window.addEventListener) return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (!event?.key) {
      memoryCache.clear();
      notifyListeners();
      return;
    }
    if (event.key.startsWith(`${COLLAPSE_STORAGE_PREFIX}:`)) {
      memoryCache.delete(event.key);
      notifyListeners();
    }
  });
}

export function readCollapseState(scopeId, explicitStorage) {
  const storageKey = getCollapseStorageKey(scopeId);
  const useDefaultCache = explicitStorage === undefined;

  if (useDefaultCache && memoryCache.has(storageKey)) {
    return memoryCache.get(storageKey);
  }

  const storage = resolveStorage(explicitStorage);
  let parsed = {};
  if (storage) {
    try {
      const raw = storage.getItem(storageKey);
      if (raw) {
        const candidate = JSON.parse(raw);
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsed = Object.fromEntries(
            Object.entries(candidate).filter(([, val]) => typeof val === 'boolean')
          );
        }
      }
    } catch {
      parsed = {};
    }
  }

  const frozen = Object.freeze({ ...parsed });
  if (useDefaultCache) {
    memoryCache.set(storageKey, frozen);
  }
  return frozen;
}

function writeCollapseState(scopeId, nextMap, explicitStorage) {
  const storageKey = getCollapseStorageKey(scopeId);
  const useDefaultCache = explicitStorage === undefined;
  const frozen = Object.freeze({ ...nextMap });

  if (useDefaultCache) {
    memoryCache.set(storageKey, frozen);
  }

  const storage = resolveStorage(explicitStorage);
  if (storage) {
    try {
      storage.setItem(storageKey, JSON.stringify(frozen));
    } catch {
      // Ignore quota / private browsing errors; in-memory state still works for the session
    }
  }

  if (useDefaultCache) {
    notifyListeners();
  }
  return frozen;
}

export function getPersistedCollapseValue(scopeId, sectionKey, defaultOpen, explicitStorage) {
  const map = readCollapseState(scopeId, explicitStorage);
  if (Object.prototype.hasOwnProperty.call(map, sectionKey)) {
    return Boolean(map[sectionKey]);
  }
  if (typeof defaultOpen === 'boolean') return defaultOpen;
  if (Object.prototype.hasOwnProperty.call(ALL_SECTION_DEFAULTS, sectionKey)) {
    return ALL_SECTION_DEFAULTS[sectionKey];
  }
  return true;
}

export function setPersistedCollapseValue(scopeId, sectionKey, isOpen, explicitStorage) {
  const current = readCollapseState(scopeId, explicitStorage);
  const nextVal = Boolean(isOpen);
  if (current[sectionKey] === nextVal) return current;
  return writeCollapseState(
    scopeId,
    {
      ...current,
      [sectionKey]: nextVal
    },
    explicitStorage
  );
}

export function setManyPersistedCollapseValues(scopeId, patchMap, explicitStorage) {
  if (!patchMap || typeof patchMap !== 'object') {
    return readCollapseState(scopeId, explicitStorage);
  }
  const current = readCollapseState(scopeId, explicitStorage);
  const merged = { ...current };
  let changed = false;

  for (const [key, val] of Object.entries(patchMap)) {
    const boolVal = Boolean(val);
    if (merged[key] !== boolVal) {
      merged[key] = boolVal;
      changed = true;
    }
  }

  if (!changed) return current;
  return writeCollapseState(scopeId, merged, explicitStorage);
}

export function resetCollapseCacheForTests() {
  memoryCache.clear();
}

function subscribeCollapseStore(callback) {
  ensureWindowStorageListener();
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

/**
 * Persists a boolean open/collapsed UI preference per experiment in localStorage.
 * Never mutates experiment records in Firebase RTDB.
 */
export function usePersistedCollapse(scopeId, sectionKey, defaultOpen) {
  const resolvedDefault =
    typeof defaultOpen === 'boolean'
      ? defaultOpen
      : Object.prototype.hasOwnProperty.call(ALL_SECTION_DEFAULTS, sectionKey)
      ? ALL_SECTION_DEFAULTS[sectionKey]
      : true;

  const getSnapshot = useCallback(
    () => getPersistedCollapseValue(scopeId, sectionKey, resolvedDefault),
    [scopeId, sectionKey, resolvedDefault]
  );

  const isOpen = useSyncExternalStore(subscribeCollapseStore, getSnapshot, getSnapshot);

  const setIsOpen = useCallback(
    (nextStateOrUpdater) => {
      const currentVal = getPersistedCollapseValue(scopeId, sectionKey, resolvedDefault);
      const nextVal =
        typeof nextStateOrUpdater === 'function'
          ? Boolean(nextStateOrUpdater(currentVal))
          : Boolean(nextStateOrUpdater);
      setPersistedCollapseValue(scopeId, sectionKey, nextVal);
    },
    [scopeId, sectionKey, resolvedDefault]
  );

  const toggleOpen = useCallback(() => {
    const currentVal = getPersistedCollapseValue(scopeId, sectionKey, resolvedDefault);
    setPersistedCollapseValue(scopeId, sectionKey, !currentVal);
  }, [scopeId, sectionKey, resolvedDefault]);

  return [isOpen, setIsOpen, toggleOpen];
}

/**
 * Provides bulk Expand All / Collapse All state and actions for an experiment page.
 */
export function useBulkCollapseController(scopeId) {
  const getSnapshot = useCallback(() => readCollapseState(scopeId), [scopeId]);
  const stateMap = useSyncExternalStore(subscribeCollapseStore, getSnapshot, getSnapshot);

  const areAllMainExpanded = MAIN_STAGE_SECTION_KEYS.every((key) =>
    Object.prototype.hasOwnProperty.call(stateMap, key)
      ? Boolean(stateMap[key])
      : ALL_SECTION_DEFAULTS[key]
  );

  const areAllMainCollapsed = MAIN_STAGE_SECTION_KEYS.every((key) =>
    Object.prototype.hasOwnProperty.call(stateMap, key)
      ? !stateMap[key]
      : !ALL_SECTION_DEFAULTS[key]
  );

  const collapseAll = useCallback(() => {
    const patch = {};
    for (const key of MAIN_STAGE_SECTION_KEYS) patch[key] = false;
    for (const key of OPTIONAL_SECTION_KEYS) patch[key] = false;
    setManyPersistedCollapseValues(scopeId, patch);
  }, [scopeId]);

  const expandAll = useCallback(() => {
    const patch = {};
    for (const key of MAIN_STAGE_SECTION_KEYS) patch[key] = true;
    for (const key of SUB_SECTION_KEYS) patch[key] = true;
    setManyPersistedCollapseValues(scopeId, patch);
  }, [scopeId]);

  return {
    areAllMainExpanded,
    areAllMainCollapsed,
    collapseAll,
    expandAll
  };
}
