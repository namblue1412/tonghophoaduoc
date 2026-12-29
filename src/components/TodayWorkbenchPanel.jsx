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
  ArrowRight
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDevice } from '../context/DeviceContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import {
  CHECKPOINT_KINDS,
  buildTodayWorkbenchList,
  formatDurationClock,
  formatRelativeCountdown
} from '../domain/labWorkbench.js';
import { ExperimentSyncBadge } from './ExperimentSyncBadge.jsx';

export function TodayWorkbenchPanel({ onOpenExperimentAction }) {
  const {
    experiments,
    savingIdsSet,
    openConflictDialog,
    togglePinExperiment,
    addExperimentCheckpoint,
    completeExperimentCheckpoint,
    removeExperimentCheckpoint,
    saveQuickBenchUpdate
  } = useExperiment();
  const { isIPhone, isIPad } = useDevice();

  // Live 1-second wall clock that refreshes immediately on phone wake / visibilitychange / focus
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showDraftsToo, setShowDraftsToo] = useState(false);

  // Modal state for 1-tap Checkpoint creation or Quick Bench Observation (always shows Reaction Code!)
  const [checkpointTarget, setCheckpointTarget] = useState(null);
  const [chkKind, setChkKind] = useState('tlc');
  const [chkMinutes, setChkMinutes] = useState('30');
  const [chkLabel, setChkLabel] = useState('');

  const [quickNoteTarget, setQuickNoteTarget] = useState(null);
  const [quickNextAction, setQuickNextAction] = useState('');
  const [quickObservation, setQuickObservation] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const interval = setInterval(tick, 1000);
    const onWake = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, []);

  useDialogKeys({
    active: Boolean(checkpointTarget || quickNoteTarget),
    onClose: () => {
      if (checkpointTarget) setCheckpointTarget(null);
      else setQuickNoteTarget(null);
    },
    busy: modalBusy
  });

  const workbenchCards = useMemo(
    () =>
      buildTodayWorkbenchList(experiments, {
        nowMs,
        savingIds: savingIdsSet,
        includeDrafts: showDraftsToo || experiments.length <= 4
      }),
    [experiments, nowMs, savingIdsSet, showDraftsToo]
  );

  const overdueTotal = workbenchCards.reduce(
    (sum, c) => sum + c.overdueCheckpoints.length,
    0
  );
  const runningTotal = workbenchCards.filter(
    (c) => c.experiment.reactionTimer?.status === 'running' || c.experiment.status === 'running'
  ).length;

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
    setNowMs(Date.now());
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
      setNowMs(Date.now());
    } finally {
      setModalBusy(false);
    }
  };

  const openQuickNoteModal = (exp) => {
    setQuickNoteTarget(exp);
    setQuickNextAction(exp.nextAction || '');
    setQuickObservation('');
  };

  const handleSaveQuickNote = async (e) => {
    e.preventDefault();
    if (!quickNoteTarget) return;
    setModalBusy(true);
    try {
      await saveQuickBenchUpdate(quickNoteTarget.id, {
        nextAction: quickNextAction,
        observationText: quickObservation
      });
      setQuickNoteTarget(null);
    } finally {
      setModalBusy(false);
    }
  };

  const getStageLabel = (status) => {
    switch (status) {
      case 'running':
        return { text: 'Đang khuấy', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' };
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

  return (
    <section
      aria-labelledby="today-workbench-heading"
      className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
    >
      {/* Workbench Header */}
      <div className="bg-slate-900 text-white px-4 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2.5 bg-teal-600 rounded-2xl shadow-sm flex-shrink-0">
            <Activity className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="today-workbench-heading" className="text-base sm:text-lg font-extrabold text-white">
                Hôm nay ở lab
              </h2>
              <span className="text-xs font-mono tabular-nums bg-teal-500/20 text-teal-200 border border-teal-400/40 px-2.5 py-0.5 rounded-full font-bold">
                {workbenchCards.length} phản ứng trực bàn
              </span>
              {runningTotal > 0 && (
                <span className="text-xs font-mono tabular-nums bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2.5 py-0.5 rounded-full font-bold">
                  {runningTotal} đang khuấy
                </span>
              )}
              {overdueTotal > 0 && (
                <span className="text-xs font-mono tabular-nums bg-rose-500/25 text-rose-200 border border-rose-400/50 px-2.5 py-0.5 rounded-full font-extrabold animate-pulse">
                  {overdueTotal} mốc quá hạn!
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Ưu tiên việc đến hạn trước · Chạm 1 bước để mở thẳng chụp TLC, ghi quan sát hoặc xem mẫu cột
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 bg-slate-800 px-3 py-2 rounded-xl border border-slate-700 cursor-pointer min-h-[44px]">
          <input
            type="checkbox"
            checked={showDraftsToo}
            onChange={(e) => setShowDraftsToo(e.target.checked)}
            className="w-4 h-4 accent-teal-500 cursor-pointer"
          />
          <span>Hiện cả bản nháp chuẩn bị</span>
        </label>
      </div>

      {/* Cards Body */}
      <div className="p-3.5 sm:p-5">
        {workbenchCards.length === 0 ? (
          <div className="text-center py-8 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
            <p className="text-sm font-bold text-slate-800">
              Chưa có phản ứng nào đang chạy, được ghim hoặc có mốc kiểm tra đến hạn.
            </p>
            <p className="text-xs text-slate-500 max-w-lg mx-auto">
              Bấm biểu tượng <strong>Ghim</strong> trên bất kỳ phản ứng nào bên dưới, bắt đầu đồng hồ khuấy, hoặc tích <strong>"Hiện cả bản nháp chuẩn bị"</strong> ở góc phải để đưa lên bàn trực.
            </p>
          </div>
        ) : (
          <div
            className={`grid gap-3.5 sm:gap-4 ${
              isIPhone ? 'grid-cols-1' : isIPad ? 'grid-cols-2' : 'grid-cols-2 xl:grid-cols-3'
            }`}
          >
            {workbenchCards.map((card) => {
              const exp = card.experiment;
              const isRunning =
                exp.reactionTimer?.status === 'running' || exp.status === 'running';
              const primaryChk = card.primaryCheckpoint;
              const isOverdue = Boolean(primaryChk?.evaluation?.isOverdue);
              const isDueSoon = Boolean(primaryChk?.evaluation?.isDueSoon);
              const stageBadge = getStageLabel(exp.status);

              return (
                <article
                  key={exp.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-3.5 transition-shadow hover:shadow-md ${
                    isOverdue
                      ? 'bg-rose-50/40 border-rose-400 ring-1 ring-rose-300'
                      : exp.pinned
                      ? 'bg-teal-50/30 border-teal-400'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Row 1: Code + Pin + Stage + Save Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenExperimentAction(exp.id)}
                          className="font-mono tabular-nums font-extrabold text-xs sm:text-sm bg-slate-900 hover:bg-teal-800 text-white px-2.5 py-1.5 rounded-xl cursor-pointer transition-colors"
                          title="Mở hồ sơ phản ứng này"
                        >
                          {exp.code}
                        </button>
                        <span
                          className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${stageBadge.cls}`}
                        >
                          {stageBadge.text}
                        </span>
                        <ExperimentSyncBadge
                          experiment={exp}
                          isSavingNow={savingIdsSet?.has(exp.id)}
                          onOpenConflict={openConflictDialog}
                          compact
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => togglePinExperiment(exp.id)}
                        aria-pressed={Boolean(exp.pinned)}
                        title={exp.pinned ? 'Bỏ ghim khỏi đầu màn hình' : 'Ghim phản ứng đang thao tác lên đầu'}
                        className={`min-h-[44px] min-w-[44px] p-2.5 rounded-xl border flex items-center justify-center cursor-pointer transition-colors flex-shrink-0 ${
                          exp.pinned
                            ? 'bg-teal-600 text-white border-teal-700 shadow-xs'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        <Pin className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Title & Series/Variable Context */}
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenExperimentAction(exp.id)}
                        className="text-left font-bold text-sm sm:text-base text-slate-900 hover:text-teal-700 line-clamp-2 cursor-pointer"
                      >
                        {exp.title || 'Thí nghiệm chưa đặt tên'}
                      </button>

                      {(exp.seriesName || exp.conditionLabel || exp.projectName) && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {exp.projectName && (
                            <span className="text-[11px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md">
                              {exp.projectName}
                            </span>
                          )}
                          {exp.seriesName && (
                            <span className="text-[11px] font-semibold bg-indigo-50 text-indigo-900 border border-indigo-200 px-2 py-0.5 rounded-md">
                              Loạt: {exp.seriesName}
                            </span>
                          )}
                          {exp.conditionLabel && (
                            <span className="text-[11px] font-bold bg-teal-50 text-teal-900 border border-teal-200 px-2 py-0.5 rounded-md">
                              {exp.conditionLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live Stirring Clock & Quick +30m TLC shortcut */}
                    <div className="bg-slate-900 text-white rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock
                          className={`w-4 h-4 flex-shrink-0 ${
                            isRunning ? 'text-emerald-400 animate-spin' : 'text-slate-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 block leading-none">
                            Đã khuấy
                          </span>
                          <span
                            className={`font-mono tabular-nums text-base sm:text-lg font-extrabold ${
                              isRunning ? 'text-emerald-300' : 'text-slate-100'
                            }`}
                          >
                            {formatDurationClock(card.liveSeconds)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleQuickPresetCheckpoint(exp, 15, 'tlc', 'Chấm TLC sau 15 phút')}
                          className="bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 text-[11px] font-mono font-bold px-2.5 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
                          title="Đặt nhanh mốc chấm TLC sau 15 phút"
                        >
                          +15p TLC
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPresetCheckpoint(exp, 30, 'tlc', 'Chấm TLC sau 30 phút')}
                          className="bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 text-[11px] font-mono font-bold px-2.5 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
                          title="Đặt nhanh mốc chấm TLC sau 30 phút"
                        >
                          +30p TLC
                        </button>
                      </div>
                    </div>

                    {/* Active Checkpoints List (Overdue / Due Soon / Scheduled) */}
                    {card.pendingCheckpoints.length > 0 && (
                      <div className="space-y-1.5">
                        {card.pendingCheckpoints.slice(0, 2).map((chk) => {
                          const ev = chk.evaluation;
                          const boxStyle = ev.isOverdue
                            ? 'bg-rose-100 border-rose-300 text-rose-950'
                            : ev.isDueSoon
                            ? 'bg-amber-100 border-amber-300 text-amber-950'
                            : 'bg-slate-100 border-slate-200 text-slate-900';

                          const timeText = ev.isOverdue
                            ? `Quá hạn ${formatRelativeCountdown(ev.overdueSeconds)}`
                            : ev.state === 'paused'
                            ? `Tạm dừng (còn ${formatRelativeCountdown(ev.remainingSeconds)})`
                            : `Còn ${formatRelativeCountdown(ev.remainingSeconds)}`;

                          return (
                            <div
                              key={chk.id}
                              className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${boxStyle}`}
                            >
                              <div className="min-w-0">
                                <div className="font-bold flex items-center gap-1.5 truncate">
                                  {ev.isOverdue && (
                                    <AlertTriangle className="w-3.5 h-3.5 text-rose-700 flex-shrink-0" />
                                  )}
                                  <span className="truncate">{chk.label}</span>
                                </div>
                                <span className="font-mono tabular-nums text-[11px] font-extrabold block mt-0.5">
                                  {timeText}
                                </span>
                              </div>

                              <div className="flex items-center gap-1 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={() => completeExperimentCheckpoint(exp.id, chk.id)}
                                  className="bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 px-2.5 py-1.5 rounded-lg text-[11px] font-bold min-h-[38px] flex items-center gap-1 cursor-pointer"
                                  title="Đánh dấu đã thực hiện xong mốc kiểm tra này"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Xong</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeExperimentCheckpoint(exp.id, chk.id)}
                                  className="p-1.5 text-slate-500 hover:text-rose-800 rounded-lg min-h-[38px] min-w-[36px] flex items-center justify-center cursor-pointer"
                                  title="Hủy mốc hẹn này"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Next Action Strip */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                          Việc tiếp theo:
                        </span>
                        <span className="font-semibold text-slate-900 block mt-0.5">
                          {card.nextActionText}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openQuickNoteModal(exp)}
                        className="text-[11px] font-bold text-teal-800 hover:underline flex-shrink-0 py-1 px-1.5 cursor-pointer"
                      >
                        Sửa
                      </button>
                    </div>
                  </div>

                  {/* Direct 1-Tap Action Buttons (Minimum 44x44px touch targets) */}
                  <div className="pt-2.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenExperimentAction(exp.id, {
                          stage: 'tlc',
                          openAddTlc: true,
                          token: Date.now()
                        })
                      }
                      className="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-xl px-2.5 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer shadow-2xs"
                      title={`Mở thẳng hộp chụp TLC của ${exp.code}`}
                    >
                      <Camera className="w-4 h-4 flex-shrink-0" />
                      <span>Chụp TLC</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openQuickNoteModal(exp)}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl px-2.5 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer"
                      title={`Ghi nhanh quan sát hoặc việc tiếp theo cho ${exp.code}`}
                    >
                      <FileEdit className="w-4 h-4 text-teal-700 flex-shrink-0" />
                      <span>Ghi nhanh</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openCheckpointModal(exp)}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl px-2.5 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer"
                      title={`Thêm mốc hẹn kiểm tra cho ${exp.code}`}
                    >
                      <BellPlus className="w-4 h-4 text-amber-700 flex-shrink-0" />
                      <span>Hẹn giờ</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onOpenExperimentAction(exp.id, {
                          stage: 'column',
                          token: Date.now()
                        })
                      }
                      className="bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl px-2.5 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer"
                      title={`Mở thẳng mục phân đoạn, mẫu gộp & cân sản phẩm của ${exp.code}`}
                    >
                      <Filter className="w-4 h-4 text-indigo-700 flex-shrink-0" />
                      <span>Xem mẫu</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* MODAL 1: ADD CUSTOM CHECKPOINT (ALWAYS SHOWS REACTION CODE!) */}
      {checkpointTarget && (
        <div className="fixed inset-0 z-[110] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm"
            onClick={() => !modalBusy && setCheckpointTarget(null)}
          />
          <form
            onSubmit={handleConfirmCheckpointModal}
            role="dialog"
            aria-modal="true"
            aria-label={`Đặt mốc kiểm tra cho ${checkpointTarget.code}`}
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            {/* Reaction Code Identification Ribbon */}
            <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-teal-300 font-bold block">
                  Đang đặt mốc hẹn cho phản ứng
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono tabular-nums font-extrabold text-sm bg-teal-600 text-white px-2 py-0.5 rounded-lg">
                    {checkpointTarget.code}
                  </span>
                  <span className="text-xs font-semibold text-slate-200 truncate">
                    {checkpointTarget.title}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCheckpointTarget(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1.5">
                Loại công việc cần kiểm tra:
              </label>
              <select
                value={chkKind}
                onChange={(e) => {
                  const k = e.target.value;
                  setChkKind(k);
                  const found = CHECKPOINT_KINDS.find((item) => item.id === k);
                  if (found) {
                    setChkLabel(found.label);
                    setChkMinutes(String(found.defaultMinutes));
                  }
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-semibold min-h-[44px]"
              >
                {CHECKPOINT_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1.5">
                Nhắc sau bao nhiêu phút (tính từ bây giờ / đồng hồ khuấy):
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[10, 15, 30, 45, 60, 120].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setChkMinutes(String(m))}
                    className={`px-3 py-1.5 rounded-xl text-xs font-mono tabular-nums font-bold min-h-[40px] cursor-pointer border ${
                      String(chkMinutes) === String(m)
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    {m >= 60 ? `${m / 60} giờ` : `${m} phút`}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min="1"
                max="2880"
                value={chkMinutes}
                onChange={(e) => setChkMinutes(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono tabular-nums font-bold min-h-[44px]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1.5">
                Nội dung nhắc cụ thể:
              </label>
              <input
                type="text"
                value={chkLabel}
                onChange={(e) => setChkLabel(e.target.value)}
                placeholder="VD: Chấm TLC hệ Hex:EtOAc 3:1..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm min-h-[44px]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCheckpointTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 min-h-[44px] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold min-h-[44px] cursor-pointer"
              >
                Lưu mốc kiểm tra
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: QUICK BENCH OBSERVATION & NEXT ACTION (ALWAYS SHOWS REACTION CODE!) */}
      {quickNoteTarget && (
        <div className="fixed inset-0 z-[110] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm"
            onClick={() => !modalBusy && setQuickNoteTarget(null)}
          />
          <form
            onSubmit={handleSaveQuickNote}
            role="dialog"
            aria-modal="true"
            aria-label={`Ghi nhanh cho ${quickNoteTarget.code}`}
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            {/* Mandatory Reaction Code Banner */}
            <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-teal-300 font-bold block">
                  Ghi nhanh tại bàn thí nghiệm
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono tabular-nums font-extrabold text-sm bg-teal-600 text-white px-2 py-0.5 rounded-lg">
                    {quickNoteTarget.code}
                  </span>
                  <span className="text-xs font-semibold text-slate-200 truncate">
                    {quickNoteTarget.title}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickNoteTarget(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1.5">
                Việc tiếp theo của phản ứng này:
              </label>
              <input
                type="text"
                value={quickNextAction}
                onChange={(e) => setQuickNextAction(e.target.value)}
                placeholder="VD: Chờ nguội lọc Buchner / Đã gửi mẫu gộp F8-F12 chạy HPLC..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-medium min-h-[44px]"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1.5">
                Quan sát hiện tượng mới (tự gắn mốc giờ):
              </label>
              <textarea
                rows={3}
                value={quickObservation}
                onChange={(e) => setQuickObservation(e.target.value)}
                placeholder="VD: Dung dịch chuyển sang màu vàng trong, bắt đầu xuất hiện tủa trắng mịn..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs sm:text-sm min-h-[84px]"
              />
            </div>

            {Array.isArray(quickNoteTarget.quickNotes) && quickNoteTarget.quickNotes.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 max-h-32 overflow-y-auto space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 block">
                  Ghi nhanh gần đây ({quickNoteTarget.quickNotes.length}):
                </span>
                {quickNoteTarget.quickNotes.slice(0, 4).map((qn) => (
                  <div key={qn.id} className="text-xs text-slate-800 border-b border-slate-200/70 pb-1 last:border-0">
                    <span className="font-mono tabular-nums text-[10px] text-teal-800 font-bold mr-1.5">
                      {qn.createdAt
                        ? new Date(qn.createdAt).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit'
                          })
                        : ''}
                    </span>
                    <span>{qn.text}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const id = quickNoteTarget.id;
                  setQuickNoteTarget(null);
                  onOpenExperimentAction(id);
                }}
                className="text-xs font-bold text-teal-800 hover:underline inline-flex items-center gap-1 py-2 cursor-pointer"
              >
                <span>Mở toàn bộ hồ sơ</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuickNoteTarget(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 min-h-[44px] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={modalBusy}
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold min-h-[44px] cursor-pointer"
                >
                  Lưu ghi nhanh
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
