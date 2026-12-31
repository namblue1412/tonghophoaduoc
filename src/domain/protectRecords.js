import { asArray, canonicalEqual, changedFields } from './experiment.js';

export function requireFullRecord(record) {
  if (!record || record._summaryOnly || record._cachedTlcCount != null || record._cachedFractionTlcCount != null) {
    throw new Error('Chưa tải đủ hồ sơ. Đã chặn ghi dữ liệu. Hãy đồng bộ lại.');
  }
}

function indexPlates(plates) {
  const index = new Map();
  for (const plate of asArray(plates)) {
    if (!plate.id || index.has(plate.id)) throw new Error('Thiếu hoặc trùng ID bản TLC. Hãy kiểm tra bản sao trước khi sửa.');
    index.set(plate.id, plate);
  }
  return index;
}

// Apply only the edits made since the form opened. Preserve new plates from other devices.
export function mergePlates(before, current, submitted, allowedDeletes = [], preferLocal = false) {
  const base = indexPlates(before);
  const latest = indexPlates(current);
  const next = indexPlates(submitted);
  for (const [id, old] of base) {
    const value = next.get(id);
    if (canonicalEqual(value, old)) continue;
    if (!value && !allowedDeletes.includes(id)) throw new Error('Đã chặn mất bản TLC chưa xác nhận xóa.');
    if (!preferLocal && !canonicalEqual(latest.get(id), old) && !canonicalEqual(latest.get(id), value)) {
      throw new Error('Xung đột tại tlcTimeline. Bản TLC đã được sửa trên thiết bị khác.');
    }
    if (value) latest.set(id, value);
    else latest.delete(id);
  }
  for (const [id, value] of next) {
    if (base.has(id)) continue;
    if (latest.has(id) && !canonicalEqual(latest.get(id), value)) throw new Error('Xung đột tại tlcTimeline. ID bản TLC đã tồn tại.');
    latest.set(id, value);
  }
  return [...latest.values()].sort((a, b) => (a.minute || 0) - (b.minute || 0));
}

export function protectCollections(base, current, patch, path = '') {
  for (const [key, value] of Object.entries(patch)) {
    const prior = base?.[key], latest = current?.[key];
    if (Array.isArray(value) || Array.isArray(prior) || Array.isArray(latest)) {
      if (!canonicalEqual(prior, latest) && !canonicalEqual(value, latest)) {
        throw new Error('Xung đột tại ' + path + key + '. Danh sách đã thay đổi, hãy kiểm tra lại trước khi lưu.');
      }
    } else if (value && typeof value === 'object') {
      protectCollections(prior, latest, value, path + key + '.');
    }
  }
}

export function rebaseForm(base, current, fields, allowedDeletes) {
  requireFullRecord(base);
  requireFullRecord(current);
  const patch = changedFields(base, {...base, ...fields}) || {};
  if ('tlcTimeline' in patch) {
    const timeline = mergePlates(base.tlcTimeline, current.tlcTimeline, patch.tlcTimeline, allowedDeletes);
    delete patch.tlcTimeline;
    protectCollections(base, current, patch);
    return {...patch, tlcTimeline:timeline};
  }
  protectCollections(base, current, patch);
  return patch;
}
