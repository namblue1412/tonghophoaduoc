import React, { useState, useEffect, useMemo } from 'react';
import {
  Camera,
  Pin,
  Clock,
  BellPlus,
  Check,
  FileEdit,
  Filter,
  AlertTriangle,
  Activity,
  X,
  Trash2,
  ArrowRight,
  Calendar,
  CalendarPlus,
  ChevronUp,
  ChevronDown,
  History,
  Play,
  CheckSquare,
  Square
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useAuth } from '../context/AuthContext';
import { useDevice } from '../context/DeviceContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { usePersistedCollapse } from '../hooks/usePersistedCollapse.js';
import { CollapseToggleButton } from './CollapseToggleButton.jsx';
import {
  CHECKPOINT_KINDS,
  WORKBENCH_SORT_MODES,
  buildV3WorkbenchPartitions
} from '../domain/labWorkbench.js';
import { readAccountResumeMap, resolveSafeExperimentResume } from '../hooks/useResumeProgress.js';
import { ExperimentSyncBadge } from './ExperimentSyncBadge.jsx';
import { LiveReactionTimerText, LiveCheckpointStatusText } from './LiveClockBadge.jsx';

export function TodayWorkbenchPanel({
  onOpenExperimentAction,
  selectedIds = [],
  onToggleSelectId
}) {
  const {
    experiments,
    savingIdsSet,
    failedSaveIdsSet,
    openConflictDialog,
    togglePinExperiment,
    addExperimentCheckpoint,
    completeExperimentCheckpoint,
    removeExperimentCheckpoint,
    saveQuickBenchUpdate,
    todayPlanState,
    todayDateKey,
    addExperimentsToToday,
    removeExperimentsFromToday,
    moveExperimentsToTomorrow,
    scheduleExperimentsForDate,
    setWorkbenchSortMode,
    reorderManualWorkbenchItem
  } = useExperiment();
  const { currentUser } = useAuth();
  const { isIPhone, isIPad, deviceType } = useDevice();

  // Periodic 15-second refresh for overdue alert transitions (1-second clock digits live inside LiveClockBadge!)
  const [alertTickMs, setAlertTickMs] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setAlertTickMs(Date.now());
    const id = setInterval(refresh, 15000);
    const onWake = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  // Persisted section collapse scoped per account
  const collapseScopeId = `wb3_${currentUser?.uid || 'anon'}`;
  const [isTodayOpen, , toggleTodayOpen] = usePersistedCollapse(collapseScopeId, 'todaySection', true);
  const [isPinnedOpen, , togglePinnedOpen] = usePersistedCollapse(collapseScopeId, 'pinnedSection', true);
  const [showAllPinnedCards, setShowAllPinnedCards] = useState(false);

  // Modals: Checkpoint, Quick Note (with editable timestamp!), Schedule Date, Yesterday Carryover, Add-to-Today Picker
  const [checkpointTarget, setCheckpointTarget] = useState(null);
  const [chkKind, setChkKind] = useState('tlc');
  const [chkMinutes, setChkMinutes] = useState('30');
  const [chkLabel, setChkLabel] = useState('');

  const [quickNoteTarget, setQuickNoteTarget] = useState(null);
  const [quickNextAction, setQuickNextAction] = useState('');
  const [quickObservation, setQuickObservation] = useState('');
  const [quickTimestamp, setQuickTimestamp] = useState('');

  const [scheduleTarget, setScheduleTarget] = useState(null);
  const [scheduleDateVal, setScheduleDateVal] = useState('');

  const [carryoverModalOpen, setCarryoverModalOpen] = useState(false);
  const [selectedCarryoverIds, setSelectedCarryoverIds] = useState([]);

  const [pickerModalOpen, setPickerModalOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [draggedCardId, setDraggedCardId] = useState(null);
  const [modalBusy, setModalBusy] = useState(false);

  useDialogKeys({
    active: Boolean(checkpointTarget || quickNoteTarget || scheduleTarget || carryoverModalOpen || pickerModalOpen),
    onClose: () => {
      if (checkpointTarget) setCheckpointTarget(null);
      else if (quickNoteTarget) setQuickNoteTarget(null);
      else if (scheduleTarget) setScheduleTarget(null);
      else if (carryoverModalOpen) setCarryoverModalOpen(false);
      else setPickerModalOpen(false);
    },
    busy: modalBusy
  });

  const partitions = useMemo(
    () =>
      buildV3WorkbenchPartitions(experiments, {
        todayDateKey,
        planState: todayPlanState,
        nowMs: alertTickMs,
        savingIds: savingIdsSet,
        failedSaveIds: failedSaveIdsSet
      }),
    [experiments, todayDateKey, todayPlanState, alertTickMs, savingIdsSet, failedSaveIdsSet]
  );

  const resumeMap = useMemo(
    () => readAccountResumeMap(currentUser?.uid, deviceType),
    [currentUser?.uid, deviceType, experiments]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toLocalDatetimeStr = (iso = new Date().toISOString()) => {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const openCheckpointModal = (exp) => {
    setCheckpointTarget(exp);
    setChkKind('tlc');
    setChkMinutes('30');
    setChkLabel('Chấm TLC kiểm tra');
  };

  const handleQuickPresetCheckpoint = async (exp, minutes, kind = 'tlc', customLabel = '') => {
    const defaultMeta = CHECKPOINT_KINDS.find((k) => k.id === kind);
    await addExperimentCheckpoint(exp.id, {
      kind,
      offsetMinutes: minutes,
      label: customLabel || `${defaultMeta?.label || 'Kiểm tra'} (${minutes}p)`
    });
    setAlertTickMs(Date.now());
  };

  const handleConfirmCheckpointModal = async (e) => {
    e.preventDefault();
    if (!checkpointTarget) return;
    setModalBusy(true);
    try {
      const mins = Math.max(1, Number(String(chkMinutes).replace(',', '.')) || 30);
      await addExperimentCheckpoint(checkpointTarget.id, {
        kind: chkKind,
        offsetMinutes: mins,
        label: chkLabel.trim() || undefined
      });
      setCheckpointTarget(null);
      setAlertTickMs(Date.now());
    } finally {
      setModalBusy(false);
    }
  };

  const openQuickNoteModal = (exp) => {
    setQuickNoteTarget(exp);
    setQuickNextAction(exp.nextAction || '');
    setQuickObservation('');
    setQuickTimestamp(toLocalDatetimeStr());
  };

  const handleSaveQuickNote = async (e) => {
    e.preventDefault();
    if (!quickNoteTarget) return;
    setModalBusy(true);
    try {
      if (quickObservation.trim()) {
        const parsedTime = quickTimestamp ? new Date(quickTimestamp) : new Date();
        const isoTime = Number.isNaN(parsedTime.getTime()) ? new Date().toISOString() : parsedTime.toISOString();
        await saveQuickBenchUpdate(quickNoteTarget.id, {
          nextAction: quickNextAction,
          observationText: `[${new Date(isoTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}] ${quickObservation.trim()}`
        });
      } else {
        await saveQuickBenchUpdate(quickNoteTarget.id, {
          nextAction: quickNextAction,
          observationText: ''
        });
      }
      setQuickNoteTarget(null);
    } finally {
      setModalBusy(false);
    }
  };

  const getStageLabel = (status) => {
    switch (status) {
      case 'running':
        return { text: 'Đang khuấy', cls: 'bg-emerald-100 text-emerald-950 border-emerald-300' };
      case 'paused':
        return { text: 'Tạm dừng', cls: 'bg-amber-100 text-amber-950 border-amber-300' };
      case 'workup':
        return { text: 'Xử lý thô', cls: 'bg-sky-100 text-sky-950 border-sky-300' };
      case 'purification':
        return { text: 'Sắc ký cột', cls: 'bg-purple-100 text-purple-950 border-purple-300' };
      case 'completed':
        return { text: 'Hoàn thành', cls: 'bg-slate-100 text-slate-800 border-slate-300' };
      default:
        return { text: 'Chuẩn bị / Nháp', cls: 'bg-slate-100 text-slate-800 border-slate-200' };
    }
  };

  const renderReactionCard = (card, { scope = 'today', visibleIds = [] } = {}) => {
    const exp = card.experiment;
    const isRunning = exp.reactionTimer?.status === 'running';
    const primaryChk = card.primaryCheckpoint;
    const isOverdue = card.overdueCheckpoints.length > 0;
    const isDueSoon = !isOverdue && card.dueSoonCheckpoints.length > 0;
    const stageBadge = getStageLabel(exp.status);
    const resumeInfo = resolveSafeExperimentResume(exp, resumeMap[exp.id]);
    const isSelected = selectedSet.has(exp.id);
    const visIdx = visibleIds.indexOf(exp.id);

    return (
      <article
        key={`${scope}-${exp.id}`}
        draggable={visibleIds.length > 1}
        onDragStart={() => setDraggedCardId(exp.id)}
        onDragOver={(e) => {
          if (draggedCardId && draggedCardId !== exp.id) e.preventDefault();
        }}
        onDrop={() => {
          if (draggedCardId && draggedCardId !== exp.id) {
            reorderManualWorkbenchItem(visibleIds, draggedCardId, { targetId: exp.id }, scope);
          }
          setDraggedCardId(null);
        }}
        className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-shadow hover:shadow-md ${
          isOverdue
            ? 'bg-rose-50/40 border-rose-400'
            : isDueSoon
            ? 'bg-amber-50/40 border-amber-400'
            : isSelected
            ? 'bg-teal-50/40 border-teal-500'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="space-y-2.5">
          {/* Row 1: Checkbox + Reaction Code + Stage + Sync + Reorder/Pin */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {onToggleSelectId && (
                <button
                  type="button"
                  onClick={() => onToggleSelectId(exp.id)}
                  aria-label={`Chọn phản ứng ${exp.code}`}
                  className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                >
                  {isSelected ? (
                    <CheckSquare className="w-4 h-4 text-teal-700" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenExperimentAction(exp.id)}
                className="font-mono tabular-nums font-extrabold text-xs sm:text-sm bg-slate-900 hover:bg-teal-700 text-white px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer min-h-[36px]"
              >
                {exp.code || 'EXP'}
              </button>
              <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${stageBadge.cls}`}>
                {stageBadge.text}
              </span>
              <ExperimentSyncBadge
                experiment={exp}
                isSavingNow={savingIdsSet?.has(exp.id)}
                onOpenConflict={openConflictDialog}
                compact
              />
            </div>

            <div className="flex items-center gap-1 flex-shrink-0">
              {visibleIds.length > 1 && (
                <div className="inline-flex items-center border border-slate-200 rounded-lg bg-slate-50">
                  <button
                    type="button"
                    disabled={visIdx <= 0}
                    onClick={() => reorderManualWorkbenchItem(visibleIds, exp.id, 'up', scope)}
                    aria-label={`Chuyển ${exp.code} lên trên`}
                    title="Đưa lên trước (ghi nhớ thứ tự thủ công)"
                    className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-30 min-h-[36px] min-w-[32px] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={visIdx < 0 || visIdx >= visibleIds.length - 1}
                    onClick={() => reorderManualWorkbenchItem(visibleIds, exp.id, 'down', scope)}
                    aria-label={`Chuyển ${exp.code} xuống dưới`}
                    title="Đưa xuống sau (ghi nhớ thứ tự thủ công)"
                    className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-30 min-h-[36px] min-w-[32px] flex items-center justify-center cursor-pointer"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => togglePinExperiment(exp.id)}
                title={exp.pinned ? 'Bỏ ghim' : 'Ghim truy cập lâu dài'}
                className={`p-2 rounded-xl border transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                  exp.pinned
                    ? 'bg-teal-600 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Pin className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Title & Series/Condition tags */}
          <div>
            <button
              type="button"
              onClick={() => onOpenExperimentAction(exp.id)}
              className="text-left text-sm sm:text-base font-bold text-slate-900 hover:text-teal-700 line-clamp-1 cursor-pointer"
            >
              {exp.title || 'Thí nghiệm chưa đặt tên'}
            </button>
            {(exp.projectName || exp.seriesName || exp.conditionLabel) && (
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                {exp.projectName && (
                  <span className="text-[11px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md">
                    {exp.projectName}
                  </span>
                )}
                {exp.seriesName && (
                  <span className="text-[11px] font-semibold bg-indigo-50 text-indigo-950 border border-indigo-200 px-2 py-0.5 rounded-md">
                    Loạt: {exp.seriesName}
                  </span>
                )}
                {exp.conditionLabel && (
                  <span className="text-[11px] font-bold bg-teal-50 text-teal-950 border border-teal-200 px-2 py-0.5 rounded-md">
                    {exp.conditionLabel}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Live Clock & Primary Checkpoint */}
          <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 font-semibold flex items-center gap-1.5">
                <Clock className={`w-3.5 h-3.5 ${isRunning ? 'text-emerald-600 animate-spin' : 'text-slate-400'}`} />
                <span>Đã khuấy:</span>
              </span>
              <span className={`font-mono tabular-nums font-extrabold text-sm ${isRunning ? 'text-emerald-700' : 'text-slate-800'}`}>
                <LiveReactionTimerText reactionTimer={exp.reactionTimer} />
              </span>
            </div>

            <div className="text-xs text-slate-800 border-t border-slate-200/70 pt-1.5 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 block">Việc tiếp theo:</span>
                <span className="font-semibold text-slate-900 line-clamp-2">{card.nextActionText}</span>
              </div>
              {resumeInfo && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenExperimentAction(exp.id, {
                      stage: resumeInfo.activeNav,
                      fractionNumber: resumeInfo.validFractionNumber,
                      restoreScroll: true,
                      token: Date.now()
                    })
                  }
                  className="flex-shrink-0 text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-2.5 py-1.5 rounded-lg min-h-[36px] cursor-pointer"
                >
                  {resumeInfo.label}
                </button>
              )}
            </div>

            {primaryChk && (
              <div
                className={`rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-2 text-xs ${
                  isOverdue
                    ? 'bg-rose-100/90 border-rose-300 text-rose-950'
                    : isDueSoon
                    ? 'bg-amber-100/90 border-amber-300 text-amber-950'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <span className="font-bold truncate block">{primaryChk.label}</span>
                  <span className="font-mono tabular-nums text-[11px] font-semibold">
                    <LiveCheckpointStatusText checkpoint={primaryChk} reactionTimer={exp.reactionTimer} />
                  </span>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => completeExperimentCheckpoint(exp.id, primaryChk.id)}
                    title="Đánh dấu hoàn thành mốc này"
                    className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white min-h-[34px] min-w-[34px] flex items-center justify-center cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeExperimentCheckpoint(exp.id, primaryChk.id)}
                    title="Xóa mốc hẹn"
                    className="p-1.5 rounded-lg bg-white/80 hover:bg-white text-slate-600 min-h-[34px] min-w-[34px] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Bench Controls (>= 44px touch targets) */}
        <div className="space-y-2 pt-1 border-t border-slate-100">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onOpenExperimentAction(exp.id, {
                  stage: 'tlc',
                  openAddTlc: true,
                  token: Date.now()
                })
              }
              className="bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs px-2 py-2.5 rounded-xl flex items-center justify-center gap-1 min-h-[44px] cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Chụp TLC</span>
            </button>
            <button
              type="button"
              onClick={() => openQuickNoteModal(exp)}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs px-2 py-2.5 rounded-xl flex items-center justify-center gap-1 min-h-[44px] cursor-pointer"
            >
              <FileEdit className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Nhật ký</span>
            </button>
            <button
              type="button"
              onClick={() => openCheckpointModal(exp)}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs px-2 py-2.5 rounded-xl flex items-center justify-center gap-1 min-h-[44px] cursor-pointer"
            >
              <BellPlus className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Hẹn mốc</span>
            </button>
          </div>

          {/* Day Planning Row: Add/Remove Today, Move Tomorrow, Schedule Date */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            {card.inToday ? (
              <button
                type="button"
                onClick={() => removeExperimentsFromToday([exp.id])}
                className="font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-lg min-h-[36px] cursor-pointer"
                title="Bỏ khỏi danh sách Hôm nay (không dừng đồng hồ, không bỏ ghim, không xóa)"
              >
                Bỏ khỏi Hôm nay
              </button>
            ) : (
              <button
                type="button"
                onClick={() => addExperimentsToToday([exp.id])}
                className="font-bold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2.5 py-1.5 rounded-lg min-h-[36px] cursor-pointer"
              >
                + Đưa vào Hôm nay
              </button>
            )}

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void moveExperimentsToTomorrow([exp.id])}
                className="font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2 py-1.5 rounded-lg min-h-[36px] cursor-pointer"
                title="Chuyển kế hoạch sang ngày mai"
              >
                Sang ngày mai
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleTarget(exp);
                  setScheduleDateVal(exp.plannedDate || todayDateKey);
                }}
                className="font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 px-2 py-1.5 rounded-lg min-h-[36px] inline-flex items-center gap-1 cursor-pointer"
                title="Hẹn ngày tiếp tục thực hiện"
              >
                <Calendar className="w-3 h-3" />
                <span>Hẹn ngày</span>
              </button>
            </div>
          </div>
        </div>
      </article>
    );
  };

  const { alerts, todayCards, pinnedCards, pinnedOnlyCards, runningCards, yesterdayCarryover } = partitions;
  const overnightOrUnplannedRunning = runningCards.filter((c) => !c.inToday);
  const displayedPinnedCards = showAllPinnedCards ? pinnedCards : pinnedOnlyCards;
  const notInTodayCandidates = useMemo(() => {
    const todayIds = new Set(todayCards.map((c) => c.experiment.id));
    const q = pickerQuery.trim().toLowerCase();
    return partitions.allActiveExperiments.filter((exp) => {
      if (todayIds.has(exp.id)) return false;
      if (!q) return true;
      return (
        String(exp.code || '').toLowerCase().includes(q) ||
        String(exp.title || '').toLowerCase().includes(q) ||
        String(exp.projectName || '').toLowerCase().includes(q)
      );
    });
  }, [partitions.allActiveExperiments, todayCards, pickerQuery]);

  return (
    <div className="space-y-4">
      {/* 1. COMPACT GLOBAL LAB ALERT BAR (Never disappears even when Today/Pinned collapse!) */}
      {alerts.hasAnyAlert && (
        <div
          role="region"
          aria-label="Cảnh báo trực bàn phòng thí nghiệm"
          className="bg-slate-900 text-white rounded-2xl px-3.5 py-2.5 border border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-extrabold text-teal-300 flex items-center gap-1.5">
              <Activity className="w-4 h-4" />
              <span>Trạng thái trực bàn:</span>
            </span>

            {alerts.runningAlerts.map((c) => (
              <button
                key={`run-${c.experiment.id}`}
                type="button"
                onClick={() => onOpenExperimentAction(c.experiment.id, { stage: 'timer' })}
                className="bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 px-2.5 py-1 rounded-full font-mono tabular-nums font-bold inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{c.experiment.code}</span>
                <LiveReactionTimerText reactionTimer={c.experiment.reactionTimer} />
              </button>
            ))}

            {alerts.overdueAlerts.map((c) => (
              <button
                key={`ovd-${c.experiment.id}`}
                type="button"
                onClick={() => onOpenExperimentAction(c.experiment.id, { stage: c.recommendedStage })}
                className="bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/60 text-rose-100 px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-300" />
                <span className="font-mono">{c.experiment.code}</span>
                <span>quá hạn TLC/mốc!</span>
              </button>
            ))}

            {alerts.dueSoonAlerts.map((c) => (
              <button
                key={`soon-${c.experiment.id}`}
                type="button"
                onClick={() => onOpenExperimentAction(c.experiment.id, { stage: c.recommendedStage })}
                className="bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-amber-300" />
                <span className="font-mono">{c.experiment.code}</span>
                <span>sắp đến hạn</span>
              </button>
            ))}

            {alerts.conflictAlerts.map((c) => (
              <button
                key={`cnf-${c.experiment.id}`}
                type="button"
                onClick={() => openConflictDialog(c.experiment.id)}
                className="bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1 rounded-full font-extrabold inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Xung đột: {c.experiment.code}</span>
              </button>
            ))}

            {alerts.pendingOrFailedAlerts.length > 0 && (
              <span className="bg-amber-500/20 border border-amber-400/40 text-amber-200 px-2.5 py-1 rounded-full font-semibold">
                {alerts.pendingOrFailedAlerts.length} hồ sơ chờ đồng bộ / lưu máy
              </span>
            )}
          </div>

          <span className="text-[11px] font-mono text-slate-400">
            Ngày làm việc: {todayDateKey}
          </span>
        </div>
      )}

      {/* 2. TODAY AT THE LAB (Strictly User-Chosen Plan for Local Date!) */}
      <section
        aria-labelledby="today-workbench-heading"
        className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
      >
        <div className="bg-slate-900 text-white px-4 py-3.5 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-teal-600 rounded-2xl flex-shrink-0">
              <CalendarPlus className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="today-workbench-heading" className="text-base sm:text-lg font-extrabold text-white">
                  Hôm nay ở lab
                </h2>
                <span className="text-xs font-mono tabular-nums bg-teal-500/20 text-teal-200 border border-teal-400/40 px-2.5 py-0.5 rounded-full font-bold">
                  {todayCards.length} mẻ đã chọn ({todayDateKey})
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Chỉ hiển thị các phản ứng bạn chủ động đưa vào kế hoạch hôm nay · Thứ tự cố định, không tự nhảy khi nhập liệu
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {yesterdayCarryover.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCarryoverIds(yesterdayCarryover.map((e) => e.id));
                  setCarryoverModalOpen(true);
                }}
                className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 text-xs font-bold px-3 py-2 rounded-xl flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                <span>Tiếp tục việc hôm qua ({yesterdayCarryover.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setPickerQuery('');
                setPickerModalOpen(true);
              }}
              className="bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold px-3.5 py-2 rounded-xl flex items-center gap-1.5 min-h-[42px] cursor-pointer"
            >
              <span>+ Chọn mẻ vào Hôm nay</span>
            </button>

            <select
              value={todayPlanState.sortMode || 'code_asc'}
              onChange={(e) => setWorkbenchSortMode(e.target.value, 'today')}
              aria-label="Sắp xếp danh sách Hôm nay"
              className="bg-slate-800 text-slate-100 border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-semibold min-h-[42px]"
            >
              {WORKBENCH_SORT_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <CollapseToggleButton
              isOpen={isTodayOpen}
              onToggle={toggleTodayOpen}
              controlsId="panel-v3-today"
              label="Hôm nay ở lab"
              variant="dark"
            />
          </div>
        </div>

        {isTodayOpen && (
          <div id="panel-v3-today" className="p-3.5 sm:p-5 space-y-4">
            {/* Overnight / Unplanned Running Reactions Banner (never lost across midnight!) */}
            {overnightOrUnplannedRunning.length > 0 && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Play className="w-4 h-4 text-emerald-700 flex-shrink-0" />
                  <span className="font-bold">
                    Đang có {overnightOrUnplannedRunning.length} phản ứng chạy đồng hồ (ngoài danh sách Hôm nay / qua đêm):
                  </span>
                  {overnightOrUnplannedRunning.map((c) => (
                    <button
                      key={c.experiment.id}
                      type="button"
                      onClick={() => onOpenExperimentAction(c.experiment.id, { stage: 'timer' })}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white font-mono tabular-nums font-bold px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer"
                    >
                      <span>{c.experiment.code}</span>
                      <LiveReactionTimerText reactionTimer={c.experiment.reactionTimer} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    addExperimentsToToday(overnightOrUnplannedRunning.map((c) => c.experiment.id))
                  }
                  className="bg-white hover:bg-emerald-100 text-emerald-950 border border-emerald-300 font-bold px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
                >
                  + Đưa vào Hôm nay
                </button>
              </div>
            )}

            {todayCards.length === 0 ? (
              <div className="text-center py-6 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
                <p className="text-sm font-bold text-slate-800">
                  Danh sách Hôm nay ({todayDateKey}) đang trống.
                </p>
                <p className="text-xs text-slate-600 max-w-xl mx-auto">
                  Ứng dụng không tự đẩy các phản ứng tạm dừng hay dở dang cũ lên đây. Bấm <strong>"+ Chọn mẻ vào Hôm nay"</strong> hoặc chọn trực tiếp từ thẻ dự án bên dưới để lên lịch buổi lab của bạn.
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-3.5 sm:gap-4 ${
                  isIPhone ? 'grid-cols-1' : isIPad ? 'grid-cols-2' : 'grid-cols-2 xl:grid-cols-3'
                }`}
              >
                {todayCards.map((card) =>
                  renderReactionCard(card, {
                    scope: 'today',
                    visibleIds: todayCards.map((c) => c.experiment.id)
                  })
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. PINNED REACTIONS SECTION (Independent from Today, Natural Code Order D1-01..D10-01!) */}
      {pinnedCards.length > 0 && (
        <section
          aria-labelledby="pinned-workbench-heading"
          className="bg-white rounded-3xl border border-slate-200 shadow-2xs overflow-hidden"
        >
          <div className="px-4 py-3 sm:px-6 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Pin className="w-4 h-4 text-teal-700" />
              <h2 id="pinned-workbench-heading" className="text-sm sm:text-base font-extrabold text-slate-900">
                Phản ứng đã ghim ({pinnedCards.length})
              </h2>
              {pinnedCards.length !== pinnedOnlyCards.length && (
                <button
                  type="button"
                  onClick={() => setShowAllPinnedCards((v) => !v)}
                  className="text-[11px] font-bold bg-teal-50 text-teal-950 border border-teal-200 px-2.5 py-1 rounded-full cursor-pointer min-h-[32px]"
                >
                  {showAllPinnedCards
                    ? 'Ẩn thẻ đã hiện ở Hôm nay'
                    : `Đang ẩn ${pinnedCards.length - pinnedOnlyCards.length} thẻ trùng với Hôm nay · Hiện đủ`}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={todayPlanState.pinnedSortMode || 'code_asc'}
                onChange={(e) => setWorkbenchSortMode(e.target.value, 'pinned')}
                aria-label="Sắp xếp phản ứng đã ghim"
                className="bg-white text-slate-800 border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold min-h-[38px]"
              >
                {WORKBENCH_SORT_MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <CollapseToggleButton
                isOpen={isPinnedOpen}
                onToggle={togglePinnedOpen}
                controlsId="panel-v3-pinned"
                label="Phản ứng đã ghim"
                variant="light"
              />
            </div>
          </div>

          {isPinnedOpen && (
            <div id="panel-v3-pinned" className="p-3.5 sm:p-5 space-y-3">
              {/* Compact strip of all pinned codes in exact natural order for 1-tap open */}
              <div className="flex flex-wrap items-center gap-1.5">
                {pinnedCards.map((c) => (
                  <button
                    key={`pin-pill-${c.experiment.id}`}
                    type="button"
                    onClick={() => onOpenExperimentAction(c.experiment.id)}
                    className="font-mono tabular-nums text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-950 border border-teal-200 px-3 py-1.5 rounded-xl min-h-[38px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pin className="w-3 h-3 text-teal-700" />
                    <span>{c.experiment.code}</span>
                  </button>
                ))}
              </div>

              {displayedPinnedCards.length > 0 && (
                <div
                  className={`grid gap-3.5 sm:gap-4 ${
                    isIPhone ? 'grid-cols-1' : isIPad ? 'grid-cols-2' : 'grid-cols-2 xl:grid-cols-3'
                  }`}
                >
                  {displayedPinnedCards.map((card) =>
                    renderReactionCard(card, {
                      scope: 'pinned',
                      visibleIds: displayedPinnedCards.map((c) => c.experiment.id)
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* MODAL A: ADD CHECKPOINT */}
      {checkpointTarget && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setCheckpointTarget(null)} />
          <form
            onSubmit={handleConfirmCheckpointModal}
            role="dialog"
            aria-modal="true"
            aria-label="Đặt mốc kiểm tra phản ứng"
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono font-extrabold text-xs bg-teal-50 text-teal-950 border border-teal-200 px-2.5 py-0.5 rounded-lg">
                  {checkpointTarget.code}
                </span>
                <h3 className="font-bold text-base text-slate-900 mt-1">Hẹn mốc kiểm tra phản ứng</h3>
              </div>
              <button type="button" onClick={() => setCheckpointTarget(null)} className="p-2 text-slate-500 min-h-[44px] min-w-[44px] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[10, 15, 30, 60, 120].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    void handleQuickPresetCheckpoint(checkpointTarget, m, chkKind);
                    setCheckpointTarget(null);
                  }}
                  className="text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-950 border border-teal-200 px-3 py-2 rounded-xl min-h-[40px] cursor-pointer"
                >
                  +{m} phút
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="font-bold text-slate-700">
                Loại kiểm tra
                <select
                  value={chkKind}
                  onChange={(e) => setChkKind(e.target.value)}
                  className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[44px]"
                >
                  {CHECKPOINT_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="font-bold text-slate-700">
                Sau (phút)
                <input
                  type="number"
                  min="1"
                  value={chkMinutes}
                  onChange={(e) => setChkMinutes(e.target.value)}
                  className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[44px]"
                />
              </label>
            </div>

            <label className="block text-xs font-bold text-slate-700">
              Nội dung nhắc
              <input
                type="text"
                value={chkLabel}
                onChange={(e) => setChkLabel(e.target.value)}
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[44px]"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCheckpointTarget(null)} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
                Hủy
              </button>
              <button type="submit" disabled={modalBusy} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white min-h-[44px] cursor-pointer">
                Lưu mốc hẹn
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL B: QUICK ACTIVITY LOG (Auto-timestamped & editable!) */}
      {quickNoteTarget && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setQuickNoteTarget(null)} />
          <form
            onSubmit={handleSaveQuickNote}
            role="dialog"
            aria-modal="true"
            aria-label="Ghi nhật ký thao tác nhanh"
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="font-mono font-extrabold text-xs bg-teal-50 text-teal-950 border border-teal-200 px-2.5 py-0.5 rounded-lg">
                  {quickNoteTarget.code}
                </span>
                <h3 className="font-bold text-base text-slate-900 mt-1">Nhật ký thao tác nhanh</h3>
              </div>
              <button type="button" onClick={() => setQuickNoteTarget(null)} className="p-2 text-slate-500 min-h-[44px] min-w-[44px] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <label className="block text-xs font-bold text-slate-700">
              Thời điểm ghi nhận (có thể chỉnh lại)
              <input
                type="datetime-local"
                value={quickTimestamp}
                onChange={(e) => setQuickTimestamp(e.target.value)}
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono text-xs min-h-[44px]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Việc tiếp theo trên bình này
              <input
                type="text"
                value={quickNextAction}
                onChange={(e) => setQuickNextAction(e.target.value)}
                placeholder="VD: Chấm TLC hệ Hex:EA 3:1 lúc 15h30..."
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              Quan sát / Thao tác vừa thực hiện
              <textarea
                rows={3}
                value={quickObservation}
                onChange={(e) => setQuickObservation(e.target.value)}
                placeholder="VD: Dung dịch chuyển vàng trong, đã nhỏ thêm 0,2 mL Et3N..."
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setQuickNoteTarget(null)} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
                Hủy
              </button>
              <button type="submit" disabled={modalBusy} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white min-h-[44px] cursor-pointer">
                Lưu nhật ký
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL C: SCHEDULE DATE */}
      {scheduleTarget && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setScheduleTarget(null)} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!scheduleDateVal) return;
              setModalBusy(true);
              try {
                await scheduleExperimentsForDate([scheduleTarget.id], scheduleDateVal, {
                  removeFromToday: scheduleDateVal !== todayDateKey
                });
                setScheduleTarget(null);
              } finally {
                setModalBusy(false);
              }
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Hẹn ngày tiếp tục phản ứng"
            className="relative z-10 bg-white rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <h3 className="font-bold text-base text-slate-900">
              Hẹn ngày thực hiện · <span className="font-mono text-teal-800">{scheduleTarget.code}</span>
            </h3>
            <label className="block text-xs font-bold text-slate-700">
              Ngày dự kiến thực hiện
              <input
                type="date"
                value={scheduleDateVal}
                onChange={(e) => setScheduleDateVal(e.target.value)}
                required
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono text-sm min-h-[44px]"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setScheduleTarget(null)} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
                Hủy
              </button>
              <button type="submit" disabled={modalBusy} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white min-h-[44px] cursor-pointer">
                Lưu lịch hẹn
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL D: CONTINUE YESTERDAY'S UNFINISHED WORK */}
      {carryoverModalOpen && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setCarryoverModalOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tiếp tục công việc hôm qua"
            className="relative z-10 bg-white rounded-3xl max-w-lg w-full p-5 shadow-2xl border border-slate-200 space-y-4 max-h-[85dvh] flex flex-col"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-base text-slate-900">
                Chọn phản ứng từ hôm qua ({partitions.yesterdayKey}) đưa sang Hôm nay
              </h3>
              <button type="button" onClick={() => setCarryoverModalOpen(false)} className="p-2 text-slate-500 min-h-[44px] min-w-[44px] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2">
              {yesterdayCarryover.map((exp) => {
                const checked = selectedCarryoverIds.includes(exp.id);
                return (
                  <label
                    key={exp.id}
                    className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedCarryoverIds((prev) =>
                          e.target.checked ? [...prev, exp.id] : prev.filter((id) => id !== exp.id)
                        )
                      }
                      className="w-4 h-4 accent-teal-600"
                    />
                    <span className="font-mono font-bold text-xs bg-slate-900 text-white px-2 py-1 rounded">
                      {exp.code}
                    </span>
                    <span className="text-xs font-semibold text-slate-800 truncate">{exp.title}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setCarryoverModalOpen(false)} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
                Hủy
              </button>
              <button
                type="button"
                disabled={selectedCarryoverIds.length === 0}
                onClick={() => {
                  addExperimentsToToday(selectedCarryoverIds);
                  setCarryoverModalOpen(false);
                }}
                className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white min-h-[44px] cursor-pointer"
              >
                Đưa {selectedCarryoverIds.length} mẻ vào Hôm nay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL E: PICK REACTIONS INTO TODAY */}
      {pickerModalOpen && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setPickerModalOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chọn phản ứng đưa vào kế hoạch Hôm nay"
            className="relative z-10 bg-white rounded-3xl max-w-lg w-full p-5 shadow-2xl border border-slate-200 space-y-4 max-h-[85dvh] flex flex-col"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-base text-slate-900">
                Chọn phản ứng đưa vào Hôm nay ({todayDateKey})
              </h3>
              <button type="button" onClick={() => setPickerModalOpen(false)} className="p-2 text-slate-500 min-h-[44px] min-w-[44px] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              type="text"
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="Tìm mã phản ứng, tên, dự án..."
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs min-h-[44px]"
            />

            <div className="flex-1 overflow-y-auto space-y-2">
              {notInTodayCandidates.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  Tất cả phản ứng phù hợp đã nằm trong danh sách Hôm nay.
                </p>
              ) : (
                notInTodayCandidates.map((exp) => (
                  <div
                    key={exp.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-xs text-teal-900 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded mr-2">
                        {exp.code}
                      </span>
                      <span className="text-xs font-semibold text-slate-800">{exp.title}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => addExperimentsToToday([exp.id])}
                      className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl min-h-[38px] flex-shrink-0 cursor-pointer"
                    >
                      + Thêm
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
