/**
 * Pure newest-to-oldest sorting utilities for Reaction TLC plates,
 * Column Fraction TLC plates, and Pooled Sample TLC groups.
 *
 * These helpers never mutate the stored arrays so Firebase RTDB snapshots
 * and report generators preserve their original array order.
 */

export function parseTlcTimestampMs(value) {
  if (!value || typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function extractEpochMsFromId(id) {
  if (!id || typeof id !== 'string') return null;
  const match = id.match(/(?:^|-)(\d{12,15})(?:-|$)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function toSafeArray(input) {
  if (Array.isArray(input)) return input.filter(Boolean);
  if (input && typeof input === 'object') return Object.values(input).filter(Boolean);
  return [];
}

function parseReactionMinute(plate) {
  if (typeof plate?.minute === 'number' && Number.isFinite(plate.minute)) {
    return plate.minute;
  }
  const cleaned = String(plate?.minute ?? '').replace(',', '.').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Sorts Mục 3 Reaction TLC plates from newest to oldest.
 * Priority:
 *  1. Capture timestamp (or creation epoch embedded in plate.id) descending
 *  2. Reaction minute descending
 *  3. Original creation index descending
 */
export function sortReactionTlcNewestFirst(tlcList) {
  const items = toSafeArray(tlcList).map((plate, originalIndex) => ({
    plate,
    originalIndex,
    timeMs: parseTlcTimestampMs(plate.timestamp) ?? extractEpochMsFromId(plate.id),
    minute: parseReactionMinute(plate)
  }));

  items.sort((a, b) => {
    if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) {
      return b.timeMs - a.timeMs;
    }
    if (a.minute !== b.minute && (a.timeMs === null || b.timeMs === null)) {
      // If one item is a newly timestamped plate and the other is legacy without timestamp,
      // prefer the timestamped plate unless the legacy plate has a strictly later reaction minute
      // and no timestamp metadata at all. When timestamps exist on modern plates, branch 1 handles it.
      if (a.timeMs !== null && b.timeMs === null) return -1;
      if (a.timeMs === null && b.timeMs !== null) return 1;
      return b.minute - a.minute;
    }
    if (a.timeMs !== null && b.timeMs === null) return -1;
    if (a.timeMs === null && b.timeMs !== null) return 1;
    if (a.minute !== b.minute) return b.minute - a.minute;
    return b.originalIndex - a.originalIndex;
  });

  return items.map((entry) => entry.plate);
}

/**
 * Sorts Mục 5.2 Column Fraction TLC plates from newest to oldest while
 * preserving each plate's true original index (`Bản #1`, `Bản #2`, `Bản #3`...)
 * and stable fallback ID (`frac-tlc-1`, `frac-tlc-2`...).
 */
export function sortFractionTlcNewestFirst(fractionTlcPlates) {
  const items = toSafeArray(fractionTlcPlates).map((plate, originalIndex) => ({
    plate,
    originalIndex,
    plateId: plate.id || `frac-tlc-${originalIndex + 1}`,
    displayName: plate.name || `Bản #${originalIndex + 1}`,
    timeMs: parseTlcTimestampMs(plate.timestamp) ?? extractEpochMsFromId(plate.id)
  }));

  items.sort((a, b) => {
    if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) {
      return b.timeMs - a.timeMs;
    }
    if (a.timeMs !== null && b.timeMs === null) return -1;
    if (a.timeMs === null && b.timeMs !== null) return 1;
    return b.originalIndex - a.originalIndex;
  });

  return items;
}

/**
 * Sorts Mục 5.3 Pooled Fraction Groups & Pooled TLC cards from newest to oldest.
 */
export function sortFractionGroupsNewestFirst(fractionGroups) {
  const items = toSafeArray(fractionGroups).map((group, originalIndex) => ({
    group,
    originalIndex,
    timeMs:
      parseTlcTimestampMs(group.tlc?.timestamp || group.tlc?.updatedAt || group.createdAt) ??
      extractEpochMsFromId(String(group.id || ''))
  }));

  items.sort((a, b) => {
    if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) {
      return b.timeMs - a.timeMs;
    }
    if (a.timeMs !== null && b.timeMs === null) return -1;
    if (a.timeMs === null && b.timeMs !== null) return 1;
    return b.originalIndex - a.originalIndex;
  });

  return items.map((entry) => entry.group);
}
