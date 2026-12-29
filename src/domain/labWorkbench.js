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
