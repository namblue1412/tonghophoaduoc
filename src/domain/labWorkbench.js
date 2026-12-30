import { asArray, timerTotal } from './experiment.js';

export const CHECKPOINT_KINDS = Object.freeze([
  { id: 'tlc', label: 'Chấm TLC kiểm tra', defaultMinutes: 30 },
  { id: 'check', label: 'Kiểm tra nhiệt độ / Quan sát', defaultMinutes: 15 },
  { id: 'addition', label: 'Nhỏ thêm thuốc thử / Xúc tác', defaultMinutes: 20 },
  { id: 'workup', label: 'Dập phản ứng / Xử lý thô', defaultMinutes: 60 }
]);

/**
 * Computes live cumulative reaction stirring time in seconds.
 * Uses wall-clock delta from `lastStartTime` when `status === 'running'`,
 * so locking a phone screen or closing/reopening the browser always yields exact elapsed time.
 */
export function computeLiveReactionSeconds(reactionTimer = {}, nowMs = Date.now()) {
  const baseSeconds = timerTotal(reactionTimer);
  if (reactionTimer?.status !== 'running' || !reactionTimer?.lastStartTime) {
    return baseSeconds;
  }
  const startMs = Date.parse(reactionTimer.lastStartTime);
  if (!Number.isFinite(startMs)) return baseSeconds;
  const liveDelta = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  return baseSeconds + liveDelta;
}

export function formatDurationClock(totalSeconds = 0) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatRelativeCountdown(seconds = 0) {
  const abs = Math.max(0, Math.floor(Math.abs(Number(seconds) || 0)));
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}g ${minutes}p` : `${hours}g`;
  }
  if (minutes > 0) {
    return secs > 0 && minutes < 5 ? `${minutes}p ${secs}s` : `${minutes} phút`;
  }
  return `${secs} giây`;
}

/**
 * Creates a persistent checkpoint anchored to the experiment's timer or wall-clock.
 * - When `mode` is `'reaction'` (default if `reactionTimer.status === 'running'` and `anchor === 'auto'`),
 *   it records both `targetElapsedSeconds` (on the reaction clock) and `dueAt` (wall-clock ISO).
 * - When `mode` is `'wallclock'`, it counts straight against `dueAt` even if reaction stirring is idle/stopped.
 */
export function createCheckpoint({
  label,
  kind = 'tlc',
  offsetMinutes = 30,
  offsetSeconds: explicitOffsetSeconds,
  anchor = 'auto', // 'auto' | 'reaction' | 'wallclock'
  reactionTimer = {},
  nowMs = Date.now()
} = {}) {
  const kindMeta = CHECKPOINT_KINDS.find((k) => k.id === kind) || CHECKPOINT_KINDS[0];
  const resolvedSeconds =
    explicitOffsetSeconds != null && Number.isFinite(Number(explicitOffsetSeconds))
      ? Math.max(1, Math.round(Number(explicitOffsetSeconds)))
      : Math.max(60, Math.round((Number(offsetMinutes) || kindMeta.defaultMinutes) * 60));

  const isRunning = reactionTimer?.status === 'running';
  const mode =
    anchor === 'reaction'
      ? 'reaction'
      : anchor === 'wallclock'
      ? 'wallclock'
      : isRunning
      ? 'reaction'
      : 'wallclock';

  const currentElapsed = computeLiveReactionSeconds(reactionTimer, nowMs);
  const targetElapsedSeconds = mode === 'reaction' ? currentElapsed + resolvedSeconds : null;
  const dueAt =
    mode === 'wallclock' || isRunning
      ? new Date(nowMs + resolvedSeconds * 1000).toISOString()
      : null;

  const cleanLabel = String(label || '').trim() || kindMeta.label;

  return {
    id: `chk-${crypto.randomUUID()}`,
    kind,
    label: cleanLabel,
    mode,
    offsetSeconds: resolvedSeconds,
    targetElapsedSeconds,
    dueAt,
    createdAt: new Date(nowMs).toISOString(),
    completedAt: null
  };
}

/**
 * Re-anchors uncompleted reaction-clock checkpoints whenever the user pauses, resumes, or resets the reaction timer.
 */
export function syncCheckpointsWithTimer(checkpoints = [], nextTimer = {}, nowMs = Date.now()) {
  const list = asArray(checkpoints);
  if (!list.length) return list;

  const currentElapsed = computeLiveReactionSeconds(nextTimer, nowMs);
  const isRunning = nextTimer?.status === 'running';

  return list.map((chk) => {
    if (!chk || chk.completedAt || chk.mode !== 'reaction' || chk.targetElapsedSeconds == null) {
      return chk;
    }
    const remaining = chk.targetElapsedSeconds - currentElapsed;
    if (remaining <= 0) {
      // Already due or overdue: preserve original past dueAt if valid so overdue duration stays accurate
      const existingDueMs = chk.dueAt ? Date.parse(chk.dueAt) : NaN;
      const resolvedDueAt =
        Number.isFinite(existingDueMs) && existingDueMs <= nowMs
          ? chk.dueAt
          : new Date(nowMs + remaining * 1000).toISOString();
      return { ...chk, dueAt: resolvedDueAt };
    }
    return {
      ...chk,
      dueAt: isRunning ? new Date(nowMs + remaining * 1000).toISOString() : null
    };
  });
}

/**
 * Evaluates a checkpoint's live countdown / overdue status at `nowMs`.
 */
export function evaluateCheckpoint(checkpoint, reactionTimer = {}, nowMs = Date.now()) {
  if (!checkpoint) {
    return { state: 'completed', remainingSeconds: 0, overdueSeconds: 0, isOverdue: false, isDueSoon: false };
  }
  if (checkpoint.completedAt) {
    return {
      state: 'completed',
      remainingSeconds: 0,
      overdueSeconds: 0,
      isOverdue: false,
      isDueSoon: false
    };
  }

  let remainingSeconds = 0;
  const isTimerRunning = reactionTimer?.status === 'running';

  if (checkpoint.mode === 'reaction' && checkpoint.targetElapsedSeconds != null) {
    const currentElapsed = computeLiveReactionSeconds(reactionTimer, nowMs);
    remainingSeconds = Math.floor(checkpoint.targetElapsedSeconds - currentElapsed);
    if (remainingSeconds <= 0) {
      // If wall-clock dueAt was also recorded in the past, use whichever reflects true overdue wall time
      const dueMs = checkpoint.dueAt ? Date.parse(checkpoint.dueAt) : NaN;
      const wallOverdue = Number.isFinite(dueMs) && dueMs <= nowMs ? Math.floor((nowMs - dueMs) / 1000) : 0;
      const overdueSeconds = Math.max(Math.abs(remainingSeconds), wallOverdue);
      return {
        state: 'overdue',
        remainingSeconds: -overdueSeconds,
        overdueSeconds,
        isOverdue: true,
        isDueSoon: false
      };
    }
    if (!isTimerRunning) {
      return {
        state: 'paused',
        remainingSeconds,
        overdueSeconds: 0,
        isOverdue: false,
        isDueSoon: false
      };
    }
  } else {
    const dueMs = checkpoint.dueAt ? Date.parse(checkpoint.dueAt) : NaN;
    remainingSeconds = Number.isFinite(dueMs) ? Math.floor((dueMs - nowMs) / 1000) : 0;
    if (remainingSeconds <= 0) {
      const overdueSeconds = Math.abs(remainingSeconds);
      return {
        state: 'overdue',
        remainingSeconds: -overdueSeconds,
        overdueSeconds,
        isOverdue: true,
        isDueSoon: false
      };
    }
  }

  const isDueSoon = remainingSeconds <= 300; // <= 5 minutes
  return {
    state: isDueSoon ? 'due_soon' : 'scheduled',
    remainingSeconds,
    overdueSeconds: 0,
    isOverdue: false,
    isDueSoon
  };
}

/**
 * Determines the canonical per-experiment persistence / cloud sync badge state.
 * Distinguishes clearly:
 *  - 'conflict'    -> "Cần xử lý xung đột"
 *  - 'local_saved' -> "Đã lưu trên máy"
 *  - 'cached'      -> "Danh sách lưu trên máy (đang đối chiếu cloud)"
 *  - 'synced'      -> "Đã đồng bộ"
 */
export function getExperimentSyncStatus(experiment, { isSavingNow = false } = {}) {
  if (experiment?.demoConflict) {
    return {
      code: 'conflict',
      label: 'Cần xử lý xung đột',
      shortLabel: 'Xung đột',
      detail: experiment.demoConflict
    };
  }
  if (experiment?.demoPending || isSavingNow) {
    return {
      code: 'local_saved',
      label: 'Đã lưu trên máy',
      shortLabel: 'Đã lưu trên máy',
      detail: isSavingNow ? 'Đang đồng bộ lên đám mây…' : 'Đã giữ bản nháp trên máy, chờ đồng bộ cloud'
    };
  }
  if (experiment?._summaryOnly) {
    return {
      code: 'cached',
      label: 'Bản lưu trên máy',
      shortLabel: 'Lưu trên máy',
      detail: 'Đang đối chiếu dữ liệu mới nhất từ đám mây…'
    };
  }
  return {
    code: 'synced',
    label: 'Đã đồng bộ',
    shortLabel: 'Đã đồng bộ',
    detail: experiment?.updatedAt ? `Cập nhật ${new Date(experiment.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : 'Đã đồng bộ đám mây'
  };
}

/**
 * Computes the next concrete action & priority score for an experiment on "Hôm nay ở lab".
 */
export function evaluateWorkbenchCard(experiment, { nowMs = Date.now(), isSavingNow = false } = {}) {
  const timer = experiment?.reactionTimer || {};
  const liveSeconds = computeLiveReactionSeconds(timer, nowMs);
  const checkpoints = asArray(experiment?.checkpoints).map((chk) => ({
    ...chk,
    evaluation: evaluateCheckpoint(chk, timer, nowMs)
  }));

  const pendingCheckpoints = checkpoints
    .filter((c) => c.evaluation.state !== 'completed')
    .sort((a, b) => a.evaluation.remainingSeconds - b.evaluation.remainingSeconds);

  const overdueCheckpoints = pendingCheckpoints.filter((c) => c.evaluation.isOverdue);
  const dueSoonCheckpoints = pendingCheckpoints.filter((c) => c.evaluation.isDueSoon);
  const primaryCheckpoint = pendingCheckpoints[0] || null;
  const syncStatus = getExperimentSyncStatus(experiment, { isSavingNow });

  const explicitNext = String(experiment?.nextAction || '').trim();
  let derivedNextAction = explicitNext;
  let recommendedStage = 'stoichiometry';

  if (primaryCheckpoint?.kind === 'tlc') recommendedStage = 'tlc';
  else if (primaryCheckpoint?.kind === 'workup' || experiment?.status === 'workup') recommendedStage = 'workup';
  else if (experiment?.status === 'purification') recommendedStage = 'column';
  else if (timer.status === 'running' || experiment?.status === 'running') recommendedStage = 'tlc';

  if (!derivedNextAction) {
    if (primaryCheckpoint) {
      derivedNextAction = primaryCheckpoint.label;
    } else {
      switch (experiment?.status) {
        case 'running':
          derivedNextAction = 'Theo dõi khuấy & chấm TLC kiểm tra tiến trình';
          break;
        case 'paused':
          derivedNextAction = 'Kiểm tra hỗn hợp tạm dừng hoặc tiếp tục khuấy';
          break;
        case 'workup':
          derivedNextAction = 'Chiết tách pha hữu cơ, cô quay & cân cắn thô';
          break;
        case 'purification':
          derivedNextAction = 'Chấm TLC phân đoạn cột, gộp mẫu & cân Eppendorf';
          break;
        case 'completed':
          derivedNextAction = 'Đã hoàn thành — sẵn sàng xuất báo cáo';
          break;
        default:
          derivedNextAction = 'Chuẩn bị dụng cụ & cân đong nạp liệu';
          break;
      }
    }
  }

  return {
    experiment,
    liveSeconds,
    checkpoints,
    pendingCheckpoints,
    overdueCheckpoints,
    dueSoonCheckpoints,
    primaryCheckpoint,
    syncStatus,
    nextActionText: derivedNextAction,
    hasExplicitNextAction: Boolean(explicitNext),
    recommendedStage
  };
}

/**
 * Filters and sorts experiments for the "Hôm nay ở lab" operational dashboard.
 * Includes pinned reactions, active runs (running/paused/workup/purification),
 * any reaction with uncompleted checkpoints or sync conflicts, and optionally drafts.
 */
export function buildTodayWorkbenchList(experiments = [], { nowMs = Date.now(), savingIds = new Set(), includeDrafts = false } = {}) {
  const activeStatuses = new Set(['running', 'paused', 'workup', 'purification']);

  const cards = asArray(experiments)
    .filter((exp) => !exp.inTrash)
    .map((exp) => evaluateWorkbenchCard(exp, { nowMs, isSavingNow: savingIds.has(exp.id) }))
    .filter((card) => {
      const exp = card.experiment;
      if (exp.pinned) return true;
      if (card.syncStatus.code === 'conflict' || card.syncStatus.code === 'local_saved') return true;
      if (card.pendingCheckpoints.length > 0) return true;
      if (exp.reactionTimer?.status === 'running') return true;
      if (activeStatuses.has(exp.status)) return true;
      if (card.hasExplicitNextAction && exp.status !== 'completed') return true;
      if (includeDrafts && exp.status === 'draft') return true;
      return false;
    });

  cards.sort((a, b) => {
    // 1. Pinned reactions always stay at the very top
    const pinDiff = Number(Boolean(b.experiment.pinned)) - Number(Boolean(a.experiment.pinned));
    if (pinDiff !== 0) return pinDiff;

    // 2. Sync conflicts needing immediate user attention
    const conflictDiff =
      Number(b.syncStatus.code === 'conflict') - Number(a.syncStatus.code === 'conflict');
    if (conflictDiff !== 0) return conflictDiff;

    // 3. Overdue checkpoints (most overdue first)
    const aOverdue = a.overdueCheckpoints.length > 0;
    const bOverdue = b.overdueCheckpoints.length > 0;
    if (aOverdue !== bOverdue) return bOverdue ? 1 : -1;
    if (aOverdue && bOverdue) {
      return (
        a.primaryCheckpoint.evaluation.remainingSeconds -
        b.primaryCheckpoint.evaluation.remainingSeconds
      );
    }

    // 4. Due soon checkpoints (earliest due first)
    const aSoon = a.dueSoonCheckpoints.length > 0;
    const bSoon = b.dueSoonCheckpoints.length > 0;
    if (aSoon !== bSoon) return bSoon ? 1 : -1;
    if (aSoon && bSoon) {
      return (
        a.primaryCheckpoint.evaluation.remainingSeconds -
        b.primaryCheckpoint.evaluation.remainingSeconds
      );
    }

    // 5. Scheduled checkpoints with active countdown
    const aSched = a.primaryCheckpoint && a.primaryCheckpoint.evaluation.state === 'scheduled';
    const bSched = b.primaryCheckpoint && b.primaryCheckpoint.evaluation.state === 'scheduled';
    if (aSched !== bSched) return bSched ? 1 : -1;
    if (aSched && bSched) {
      return (
        a.primaryCheckpoint.evaluation.remainingSeconds -
        b.primaryCheckpoint.evaluation.remainingSeconds
      );
    }

    // 6. Actively stirring reactions first
    const aRunning = a.experiment.reactionTimer?.status === 'running' || a.experiment.status === 'running';
    const bRunning = b.experiment.reactionTimer?.status === 'running' || b.experiment.status === 'running';
    if (aRunning !== bRunning) return bRunning ? 1 : -1;

    // 7. Most recently updated
    const timeA = Date.parse(a.experiment.updatedAt || a.experiment.createdAt || a.experiment.date || 0) || 0;
    const timeB = Date.parse(b.experiment.updatedAt || b.experiment.createdAt || b.experiment.date || 0) || 0;
    return timeB - timeA;
  });

  return cards;
}

// ============================================================================
// MEDCHEM ELN 3.0 — NATURAL CODE COLLATOR, INDEPENDENT TODAY PLAN, ARCHIVE & BULK TIMERS
// ============================================================================

const VI_NATURAL_COLLATOR = new Intl.Collator('vi', {
  numeric: true,
  sensitivity: 'base'
});

export const WORKBENCH_SORT_MODES = Object.freeze([
  { id: 'code_asc', label: 'Mã phản ứng A → Z (Mặc định)' },
  { id: 'code_desc', label: 'Mã phản ứng Z → A' },
  { id: 'project', label: 'Theo Dự án / Loạt' },
  { id: 'started_at', label: 'Theo giờ bắt đầu khuấy' },
  { id: 'next_check', label: 'Theo mốc kiểm tra kế tiếp' },
  { id: 'manual', label: 'Thủ công (Kéo thả / Lên-Xuống)' }
]);

export const TODAY_PLAN_STORAGE_PREFIX = 'medchem_today_plan_v3';

function normalizeCodeForSort(rawCode) {
  return String(rawCode ?? '').trim().replace(/\s+/g, ' ');
}

/**
 * Natural alphanumeric Vietnamese comparator for reaction codes:
 * D1-01 < D1-02 < D1-03 < D1-09 < D1-10 < D2-01 < D10-01.
 * Empty codes always sort last. Ties break by raw code string, then stable `id` (NEVER `updatedAt`!).
 */
export function compareExperimentCodesNatural(expA, expB) {
  const rawA = String(expA?.code ?? '');
  const rawB = String(expB?.code ?? '');
  const normA = normalizeCodeForSort(rawA);
  const normB = normalizeCodeForSort(rawB);

  if (!normA && normB) return 1;
  if (normA && !normB) return -1;
  if (normA && normB) {
    const cmp = VI_NATURAL_COLLATOR.compare(normA, normB);
    if (cmp !== 0) return cmp;
    const exactCmp = rawA.localeCompare(rawB, 'vi');
    if (exactCmp !== 0) return exactCmp;
  }
  return String(expA?.id ?? '').localeCompare(String(expB?.id ?? ''));
}

function getEarliestSessionStartMs(exp) {
  const timer = exp?.reactionTimer || {};
  const times = [];
  if (timer.lastStartTime) {
    const t = Date.parse(timer.lastStartTime);
    if (Number.isFinite(t)) times.push(t);
  }
  for (const it of asArray(timer.intervals)) {
    const t = Date.parse(it?.startTime);
    if (Number.isFinite(t)) times.push(t);
  }
  return times.length > 0 ? Math.min(...times) : Infinity;
}

/**
 * Sorts experiments deterministically without jumping when TLC, notes, timer status,
 * sync timestamps (`updatedAt`), or alerts change (unless the user explicitly picks `next_check`).
 */
export function sortExperimentsStable(
  experiments = [],
  { sortMode = 'code_asc', manualOrderIds = [], nowMs = Date.now() } = {}
) {
  const list = [...asArray(experiments)];

  if (sortMode === 'manual') {
    const indexMap = new Map();
    asArray(manualOrderIds).forEach((id, idx) => {
      if (id && !indexMap.has(id)) indexMap.set(id, idx);
    });
    list.sort((a, b) => {
      const idxA = indexMap.has(a.id) ? indexMap.get(a.id) : Infinity;
      const idxB = indexMap.has(b.id) ? indexMap.get(b.id) : Infinity;
      if (idxA !== idxB) return idxA - idxB;
      // Newly added experiments not yet in manualOrderIds append to the end in natural code order
      return compareExperimentCodesNatural(a, b);
    });
    return list;
  }

  if (sortMode === 'code_desc') {
    list.sort((a, b) => {
      const normA = normalizeCodeForSort(a?.code);
      const normB = normalizeCodeForSort(b?.code);
      if (!normA && normB) return 1;
      if (normA && !normB) return -1;
      return -compareExperimentCodesNatural(a, b);
    });
    return list;
  }

  if (sortMode === 'project') {
    list.sort((a, b) => {
      const projA = String(a?.projectName || a?.seriesName || '').trim();
      const projB = String(b?.projectName || b?.seriesName || '').trim();
      if (!projA && projB) return 1;
      if (projA && !projB) return -1;
      if (projA && projB) {
        const cmp = VI_NATURAL_COLLATOR.compare(projA, projB);
        if (cmp !== 0) return cmp;
      }
      return compareExperimentCodesNatural(a, b);
    });
    return list;
  }

  if (sortMode === 'started_at') {
    list.sort((a, b) => {
      const startA = getEarliestSessionStartMs(a);
      const startB = getEarliestSessionStartMs(b);
      if (startA !== startB) return startA - startB;
      return compareExperimentCodesNatural(a, b);
    });
    return list;
  }

  if (sortMode === 'next_check') {
    const nextRem = (exp) => {
      const evals = asArray(exp?.checkpoints)
        .map((chk) => evaluateCheckpoint(chk, exp?.reactionTimer, nowMs))
        .filter((ev) => ev.state !== 'completed');
      if (!evals.length) return Infinity;
      return Math.min(...evals.map((ev) => ev.remainingSeconds));
    };
    list.sort((a, b) => {
      const remA = nextRem(a);
      const remB = nextRem(b);
      if (remA !== remB) return remA - remB;
      return compareExperimentCodesNatural(a, b);
    });
    return list;
  }

  // Default: 'code_asc' (Natural code order)
  list.sort(compareExperimentCodesNatural);
  return list;
}

/**
 * Moves `targetId` up (-1), down (+1), or before/at `beforeId` inside a manual order array,
 * seeded with the full visible ID list so every item has a stable index.
 */
export function reorderManualExperimentIds(currentVisibleIds = [], existingManualIds = [], targetId, action) {
  const baseOrder = [];
  const seen = new Set();
  for (const id of [...asArray(existingManualIds), ...asArray(currentVisibleIds)]) {
    if (id && !seen.has(id)) {
      seen.add(id);
      baseOrder.push(id);
    }
  }
  const fromIdx = baseOrder.indexOf(targetId);
  if (fromIdx < 0) return baseOrder;

  if (action === 'up' || action === 'down') {
    // Move relative to the currently visible subset so hidden items don't swallow a single click
    const visibleInOrder = baseOrder.filter((id) => currentVisibleIds.includes(id));
    const visIdx = visibleInOrder.indexOf(targetId);
    const swapVisIdx = action === 'up' ? visIdx - 1 : visIdx + 1;
    if (visIdx < 0 || swapVisIdx < 0 || swapVisIdx >= visibleInOrder.length) return baseOrder;
    const neighborId = visibleInOrder[swapVisIdx];
    const toIdx = baseOrder.indexOf(neighborId);
    const copy = [...baseOrder];
    [copy[fromIdx], copy[toIdx]] = [copy[toIdx], copy[fromIdx]];
    return copy;
  }

  if (action && typeof action === 'object' && action.targetId && action.targetId !== targetId) {
    const copy = baseOrder.filter((id) => id !== targetId);
    const toIdx = copy.indexOf(action.targetId);
    if (toIdx < 0) return [...copy, targetId];
    copy.splice(toIdx, 0, targetId);
    return copy;
  }

  return baseOrder;
}

// ============================================================================
// LOCAL CALENDAR DATE & ACCOUNT-SCOPED TODAY PLAN STORAGE
// ============================================================================

export function formatLocalDateKey(dateOrMs = new Date()) {
  const d = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  return `${valid.getFullYear()}-${String(valid.getMonth() + 1).padStart(2, '0')}-${String(valid.getDate()).padStart(2, '0')}`;
}

export function offsetLocalDateKey(baseDateKey, deltaDays = 1) {
  const m = String(baseDateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const base = m
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
    : new Date();
  base.setDate(base.getDate() + Number(deltaDays || 0));
  return formatLocalDateKey(base);
}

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

export function getTodayPlanStorageKey(uid) {
  return `${TODAY_PLAN_STORAGE_PREFIX}:${String(uid || '').trim()}`;
}

export function emptyTodayPlanState() {
  return {
    byDate: {},
    excludedByDate: {},
    sortMode: 'code_asc',
    pinnedSortMode: 'code_asc',
    manualTodayOrder: [],
    manualPinnedOrder: []
  };
}

export function readTodayPlanState(uid, explicitStorage) {
  if (!uid) return emptyTodayPlanState();
  const storage = resolveStorage(explicitStorage);
  if (!storage) return emptyTodayPlanState();
  try {
    const raw = storage.getItem(getTodayPlanStorageKey(uid));
    if (!raw) return emptyTodayPlanState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyTodayPlanState();
    return {
      byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {},
      excludedByDate:
        parsed.excludedByDate && typeof parsed.excludedByDate === 'object' ? parsed.excludedByDate : {},
      sortMode: parsed.sortMode || 'code_asc',
      pinnedSortMode: parsed.pinnedSortMode || 'code_asc',
      manualTodayOrder: asArray(parsed.manualTodayOrder),
      manualPinnedOrder: asArray(parsed.manualPinnedOrder)
    };
  } catch {
    return emptyTodayPlanState();
  }
}

export function writeTodayPlanState(uid, nextState, explicitStorage) {
  if (!uid) return emptyTodayPlanState();
  const safe = {
    ...emptyTodayPlanState(),
    ...(nextState || {})
  };
  const storage = resolveStorage(explicitStorage);
  if (storage) {
    try {
      storage.setItem(getTodayPlanStorageKey(uid), JSON.stringify(safe));
    } catch {}
  }
  return safe;
}

export function scheduleIdsForDateInPlan(planState, ids = [], targetDateKey, { removeFromDateKey = null } = {}) {
  const cleanIds = [...new Set(asArray(ids).filter(Boolean))];
  if (!cleanIds.length || !targetDateKey) return planState || emptyTodayPlanState();
  const current = planState || emptyTodayPlanState();
  const nextByDate = { ...current.byDate };
  const nextExcluded = { ...current.excludedByDate };

  if (removeFromDateKey && removeFromDateKey !== targetDateKey) {
    nextByDate[removeFromDateKey] = asArray(nextByDate[removeFromDateKey]).filter(
      (id) => !cleanIds.includes(id)
    );
    nextExcluded[removeFromDateKey] = [
      ...new Set([...asArray(nextExcluded[removeFromDateKey]), ...cleanIds])
    ];
  }

  nextByDate[targetDateKey] = [
    ...new Set([...asArray(nextByDate[targetDateKey]), ...cleanIds])
  ];
  nextExcluded[targetDateKey] = asArray(nextExcluded[targetDateKey]).filter(
    (id) => !cleanIds.includes(id)
  );

  return {
    ...current,
    byDate: nextByDate,
    excludedByDate: nextExcluded
  };
}

export function removeIdsFromDateInPlan(planState, ids = [], dateKey) {
  const cleanIds = new Set(asArray(ids).filter(Boolean));
  if (!cleanIds.size || !dateKey) return planState || emptyTodayPlanState();
  const current = planState || emptyTodayPlanState();
  return {
    ...current,
    byDate: {
      ...current.byDate,
      [dateKey]: asArray(current.byDate?.[dateKey]).filter((id) => !cleanIds.has(id))
    },
    excludedByDate: {
      ...current.excludedByDate,
      [dateKey]: [...new Set([...asArray(current.excludedByDate?.[dateKey]), ...cleanIds])]
    }
  };
}

/**
 * Checks whether an experiment can be archived.
 * Active stirring timers MUST NOT be archived while running.
 */
export function canArchiveExperiment(experiment) {
  if (!experiment || experiment.inTrash) {
    return { allowed: false, reason: 'Không thể lưu trữ phản ứng đã nằm trong thùng rác.' };
  }
  if (experiment.reactionTimer?.status === 'running') {
    return {
      allowed: false,
      reason: `Phản ứng ${experiment.code || ''} đang chạy đồng hồ khuấy. Vui lòng tạm dừng hoặc dừng đồng hồ trước khi lưu trữ.`
    };
  }
  return { allowed: true, reason: '' };
}

/**
 * Partitions an account's experiments into the 5 independent v3 views:
 * - `today`: ONLY experiments explicitly planned for `todayDateKey` (via `todayPlan.byDate[todayDateKey]` or `exp.plannedDate === todayDateKey`, minus `excludedByDate[todayDateKey]`)!
 *            NEVER auto-adds paused/workup/purification/pinned/recently-edited runs!
 * - `pinned`: `exp.pinned && !exp.archived && !exp.inTrash`
 * - `running`: `exp.reactionTimer?.status === 'running' && !exp.inTrash` (includes overnight runs!)
 * - `allActive`: `!exp.archived && !exp.inTrash`
 * - `archived`: `exp.archived && !exp.inTrash`
 * Plus `yesterdayCarryover`: unfinished experiments from yesterday's plan not yet in today's plan.
 */
export function buildV3WorkbenchPartitions(
  experiments = [],
  {
    todayDateKey = formatLocalDateKey(),
    planState = emptyTodayPlanState(),
    nowMs = Date.now(),
    savingIds = new Set(),
    failedSaveIds = new Set()
  } = {}
) {
  const safePlan = planState || emptyTodayPlanState();
  const explicitTodaySet = new Set(asArray(safePlan.byDate?.[todayDateKey]));
  const excludedTodaySet = new Set(asArray(safePlan.excludedByDate?.[todayDateKey]));
  const yesterdayKey = offsetLocalDateKey(todayDateKey, -1);
  const yesterdaySet = new Set(asArray(safePlan.byDate?.[yesterdayKey]));

  const nonTrashed = asArray(experiments).filter((e) => e && !e.inTrash);

  const isSelectedForToday = (exp) => {
    if (!exp || exp.inTrash || exp.archived) return false;
    if (excludedTodaySet.has(exp.id)) return false;
    return explicitTodaySet.has(exp.id) || String(exp.plannedDate || '').trim() === todayDateKey;
  };

  const todayRaw = nonTrashed.filter(isSelectedForToday);
  const pinnedRaw = nonTrashed.filter((e) => Boolean(e.pinned) && !e.archived);
  const runningRaw = nonTrashed.filter((e) => e.reactionTimer?.status === 'running');
  const allActiveRaw = nonTrashed.filter((e) => !e.archived);
  const archivedRaw = nonTrashed.filter((e) => Boolean(e.archived));

  const todaySorted = sortExperimentsStable(todayRaw, {
    sortMode: safePlan.sortMode || 'code_asc',
    manualOrderIds: safePlan.manualTodayOrder,
    nowMs
  });

  const pinnedSorted = sortExperimentsStable(pinnedRaw, {
    sortMode: safePlan.pinnedSortMode || safePlan.sortMode || 'code_asc',
    manualOrderIds: safePlan.manualPinnedOrder,
    nowMs
  });

  const runningSorted = sortExperimentsStable(runningRaw, {
    sortMode: 'code_asc',
    nowMs
  });

  const allActiveSorted = sortExperimentsStable(allActiveRaw, {
    sortMode: safePlan.sortMode || 'code_asc',
    manualOrderIds: safePlan.manualTodayOrder,
    nowMs
  });

  const archivedSorted = sortExperimentsStable(archivedRaw, {
    sortMode: 'code_asc',
    nowMs
  });

  const todayIdSet = new Set(todaySorted.map((e) => e.id));

  // Unfinished items from yesterday's explicit plan (or plannedDate === yesterdayKey) not yet in Today
  const yesterdayCarryover = sortExperimentsStable(
    nonTrashed.filter((e) => {
      if (e.archived || todayIdSet.has(e.id)) return false;
      if (e.status === 'completed' && e.reactionTimer?.status !== 'running') return false;
      return yesterdaySet.has(e.id) || String(e.plannedDate || '').trim() === yesterdayKey;
    }),
    { sortMode: 'code_asc', nowMs }
  );

  const decorate = (exp) => {
    const card = evaluateWorkbenchCard(exp, { nowMs, isSavingNow: savingIds.has(exp.id) });
    const syncStatus = failedSaveIds.has(exp.id) && !exp.demoConflict && !exp.demoPending
      ? {
          code: 'failed',
          label: 'Lưu thất bại',
          shortLabel: 'Lỗi lưu',
          detail: 'Thao tác lưu gần nhất chưa thành công'
        }
      : card.syncStatus;
    return {
      ...card,
      syncStatus,
      inToday: todayIdSet.has(exp.id)
    };
  };

  // Compact Global Alert Summary across ALL non-trashed experiments (never hidden even when sections collapse!)
  const allEvaluated = nonTrashed.map(decorate);
  const runningAlerts = allEvaluated.filter((c) => c.experiment.reactionTimer?.status === 'running');
  const overdueAlerts = allEvaluated.filter((c) => c.overdueCheckpoints.length > 0);
  const dueSoonAlerts = allEvaluated.filter(
    (c) => c.overdueCheckpoints.length === 0 && c.dueSoonCheckpoints.length > 0
  );
  const conflictAlerts = allEvaluated.filter((c) => c.syncStatus.code === 'conflict');
  const pendingOrFailedAlerts = allEvaluated.filter(
    (c) => c.syncStatus.code === 'local_saved' || c.syncStatus.code === 'failed'
  );

  return {
    todayDateKey,
    yesterdayKey,
    todayCards: todaySorted.map(decorate),
    pinnedCards: pinnedSorted.map(decorate),
    // Pinned items not already rendered in Today (prevents duplicating large cards when both sections are open)
    pinnedOnlyCards: pinnedSorted.filter((e) => !todayIdSet.has(e.id)).map(decorate),
    runningCards: runningSorted.map(decorate),
    allActiveExperiments: allActiveSorted,
    archivedExperiments: archivedSorted,
    yesterdayCarryover,
    alerts: {
      runningAlerts,
      overdueAlerts,
      dueSoonAlerts,
      conflictAlerts,
      pendingOrFailedAlerts,
      hasAnyAlert:
        runningAlerts.length > 0 ||
        overdueAlerts.length > 0 ||
        dueSoonAlerts.length > 0 ||
        conflictAlerts.length > 0 ||
        pendingOrFailedAlerts.length > 0
    }
  };
}

// ============================================================================
// P1 #9 & #10 — BULK REACTION TIMER & BULK BENCH CONDITION OPERATIONS
// ============================================================================

/**
 * Previews which selected experiments are eligible vs skipped for a bulk timer action
 * ('start' | 'pause' | 'stop'), with explicit Vietnamese explanations.
 */
export function previewBulkTimerOperation(experiments = [], selectedIds = [], action = 'start') {
  const idSet = new Set(asArray(selectedIds));
  const chosen = asArray(experiments).filter((e) => idSet.has(e.id));
  const valid = [];
  const skipped = [];

  for (const exp of chosen) {
    if (exp.inTrash) {
      skipped.push({ experiment: exp, reason: 'Đang nằm trong thùng rác' });
      continue;
    }
    if (exp.archived) {
      skipped.push({ experiment: exp, reason: 'Đang ở mục Lưu trữ — cần khôi phục trước khi bấm giờ' });
      continue;
    }
    const timerStatus = exp.reactionTimer?.status || 'idle';
    if (action === 'start') {
      if (timerStatus === 'running') {
        skipped.push({ experiment: exp, reason: 'Đồng hồ đang chạy sẵn — bỏ qua để không nhân đôi phiên' });
      } else {
        valid.push(exp);
      }
    } else if (action === 'pause' || action === 'stop') {
      if (timerStatus !== 'running') {
        skipped.push({ experiment: exp, reason: 'Đồng hồ chưa chạy — không cần dừng' });
      } else {
        valid.push(exp);
      }
    }
  }

  return { action, valid, skipped };
}

/**
 * Computes the next `reactionTimer` + `status` + `checkpoints` patch for one experiment
 * participating in a bulk timer action at shared `actionIso` with idempotent `operationId`.
 */
export function buildBulkTimerPatchForExperiment(
  exp,
  { action = 'start', actionIso = new Date().toISOString(), operationId = 'bulk-op', note = '' } = {}
) {
  const timer = exp?.reactionTimer || {};
  const intervals = asArray(timer.intervals);
  const actionMs = Date.parse(actionIso) || Date.now();
  const intervalId = `interval-${operationId}-${exp.id}`;

  // Idempotency guard: if this operationId was already applied to this experiment, return null (no-op)
  if (timer.lastBulkTimerOpId === operationId || intervals.some((it) => it?.id === intervalId)) {
    return null;
  }

  if (action === 'start') {
    if (timer.status === 'running') return null;
    const nextTimer = {
      ...timer,
      status: 'running',
      totalSeconds: timerTotal({ intervals }),
      lastStartTime: actionIso,
      lastBulkTimerOpId: operationId,
      intervals
    };
    return {
      status: 'running',
      reactionTimer: nextTimer,
      checkpoints: syncCheckpointsWithTimer(exp.checkpoints, nextTimer, actionMs)
    };
  }

  if (action === 'pause' || action === 'stop') {
    if (timer.status !== 'running') return null;
    const startMs = timer.lastStartTime ? Date.parse(timer.lastStartTime) : actionMs;
    const elapsed = Number.isFinite(startMs) && actionMs >= startMs ? Math.floor((actionMs - startMs) / 1000) : 0;
    const newInterval = {
      id: intervalId,
      startTime: timer.lastStartTime || actionIso,
      endTime: actionIso,
      durationSeconds: elapsed,
      note: String(note || '').trim() || `Phiên #${intervals.length + 1}`
    };
    const nextIntervals = [newInterval, ...intervals];
    const nextTimer = {
      ...timer,
      status: action === 'stop' ? 'stopped' : 'paused',
      totalSeconds: timerTotal({ intervals: nextIntervals }),
      lastStartTime: null,
      lastBulkTimerOpId: operationId,
      intervals: nextIntervals
    };
    return {
      status: action === 'stop' ? (exp.status === 'running' ? 'workup' : exp.status) : 'paused',
      reactionTimer: nextTimer,
      checkpoints: syncCheckpointsWithTimer(exp.checkpoints, nextTimer, actionMs)
    };
  }

  return null;
}
