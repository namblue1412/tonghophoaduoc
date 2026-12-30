import { asArray } from '../domain/experiment.js';

export const RESUME_PROGRESS_PREFIX = 'medchem_resume_progress_v3';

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

export function getResumeStorageKey(uid, deviceType = 'default') {
  return `${RESUME_PROGRESS_PREFIX}:${String(uid || '').trim()}:${String(deviceType || 'default').trim()}`;
}

export function readAccountResumeMap(uid, deviceType = 'default', explicitStorage) {
  if (!uid) return {};
  const storage = resolveStorage(explicitStorage);
  if (!storage) return {};
  try {
    const raw = storage.getItem(getResumeStorageKey(uid, deviceType));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeExperimentResumeState(
  uid,
  experimentId,
  patch = {},
  { deviceType = 'default', storage: explicitStorage } = {}
) {
  if (!uid || !experimentId) return null;
  const currentMap = readAccountResumeMap(uid, deviceType, explicitStorage);
  const prev = currentMap[experimentId] || {};
  const nextEntry = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  const nextMap = {
    ...currentMap,
    [experimentId]: nextEntry
  };
  const storage = resolveStorage(explicitStorage);
  if (storage) {
    try {
      storage.setItem(getResumeStorageKey(uid, deviceType), JSON.stringify(nextMap));
    } catch {}
  }
  return nextEntry;
}

/**
 * Resolves a safe, actionable resume target for an experiment (`P1 #12`).
 * If `lastFractionNumber` (e.g. `35`) was saved, checks whether tube `35` still exists;
 * if tube `35` was deleted, falls back cleanly to the `column` purification stage without broken focus!
 */
export function resolveSafeExperimentResume(experiment, savedResume = null) {
  if (!experiment || !savedResume) return null;
  const activeNav = savedResume.activeNav || 'stoichiometry';
  const viewMode = savedResume.viewMode || 'all';
  const scrollY = Number(savedResume.scrollY) > 0 ? Number(savedResume.scrollY) : 0;

  let validFractionNumber = null;
  let fallbackToPurification = false;
  if (savedResume.lastFractionNumber != null) {
    const num = Number(savedResume.lastFractionNumber);
    const exists = asArray(experiment.columnAndYield?.fractions).some(
      (f) => Number(f?.number) === num
    );
    if (exists) {
      validFractionNumber = num;
    } else {
      fallbackToPurification = true;
    }
  }

  const label = validFractionNumber
    ? `Tiếp tục ống F${validFractionNumber}`
    : fallbackToPurification || activeNav === 'column'
    ? 'Tiếp tục phần Sắc ký cột'
    : activeNav === 'tlc'
    ? 'Tiếp tục phần TLC'
    : activeNav === 'workup'
    ? 'Tiếp tục phần Xử lý thô'
    : activeNav === 'timer'
    ? 'Tiếp tục phần Bấm giờ'
    : 'Tiếp tục phần Cân đong';

  return {
    activeNav: validFractionNumber || fallbackToPurification ? 'column' : activeNav,
    viewMode,
    scrollY,
    validFractionNumber,
    fallbackToPurification,
    label
  };
}

export function isUserActivelyTypingInField(doc = typeof document !== 'undefined' ? document : null) {
  const el = doc?.activeElement;
  if (!el) return false;
  const tag = String(el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}
