import { useDialogKeys } from '../hooks/useDialogKeys.js';
import React, { useState, useEffect, useRef } from 'react';
import {
  Timer,
  Play,
  Pause,
  RotateCcw,
  Clock,
  Thermometer,
  RotateCw,
  PlusCircle,
  FileText,
  AlertTriangle,
  History,
  CheckCircle,
  Edit3,
  Trash2,
  Plus,
  X,
  Save,
  AlertCircle,
  BellPlus,
  Check
} from 'lucide-react';

import { duration } from '../domain/experiment.js';
import { localDate } from '../domain/chemistry.js';
import { evaluateCheckpoint, formatRelativeCountdown } from '../domain/labWorkbench.js';
import { usePersistedCollapse } from '../hooks/usePersistedCollapse';
import { CollapseToggleButton } from './CollapseToggleButton';

export const ReactionTimer = ({
  experimentId,
  experimentCode = '',
  experimentTitle = '',
  timerData,
  onChange,
  experimentStatus,
  onStatusChange,
  checkpoints = [],
  onAddCheckpoint,
  onCompleteCheckpoint,
  onRemoveCheckpoint
}) => {
  const [isMainOpen, , toggleMainOpen] = usePersistedCollapse(experimentId, 'timer', true);
  const [isHistoryOpen, , toggleHistoryOpen] = usePersistedCollapse(experimentId, 'timer.history', true);
  const [customChkMinutes, setCustomChkMinutes] = useState('30');
  const [customChkLabel, setCustomChkLabel] = useState('');
  const [chkTickNow, setChkTickNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setChkTickNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const {
    status = 'idle', // 'idle' | 'running' | 'paused' | 'stopped'
    totalSeconds = 0,
    lastStartTime = null,
    temperature = '',
    stirringSpeed = '600 rpm',
    intervals = []
  } = timerData || {};

  const safeIntervals = Array.isArray(intervals)
    ? intervals.filter(Boolean)
    : intervals && typeof intervals === 'object'
    ? Object.values(intervals).filter(Boolean)
    : [];

  const [currentSessionSeconds, setCurrentSessionSeconds] = useState(0);
  const [justPausedSessionId, setJustPausedSessionId] = useState(null);
  const intervalRef = useRef(null);

  // Edit Session Modal State
  const [editingSession, setEditingSession] = useState(null);

  // Add Manual Session Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [manualSessionData, setManualSessionData] = useState({
    hours: '1',
    minutes: '0',
    seconds: '0',
    note: '',
    date: localDate()
  });

  // Compute true elapsed seconds from lastStartTime (immune to background tab throttling or unmounts)
  const computeLiveElapsedSeconds = (startIso, endIso = null, fallbackSecs = 0) => {
    if (startIso) {
      const startMs = new Date(startIso).getTime();
      const endMs = endIso ? new Date(endIso).getTime() : Date.now();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        const wallSecs = Math.floor((endMs - startMs) / 1000);
        return Math.max(0, wallSecs);
      }
    }
    return Math.max(0, Number(fallbackSecs) || 0);
  };

  // Recover interval duration if durationSeconds was 0/1 despite a larger startTime -> endTime difference
  const getIntervalDurationSeconds = (it) => {
    return duration(it);
  };

  // Live timer tick when status is 'running' (runs immediately on mount & when waking up phone/tab)
  useEffect(() => {
    if (status === 'running') {
      const startTime = lastStartTime ? new Date(lastStartTime).getTime() : Date.now();
      const updateTick = () => {
        const now = Date.now();
        const diffSeconds = Number.isFinite(startTime) ? Math.max(0, Math.floor((now - startTime) / 1000)) : 0;
        setCurrentSessionSeconds(diffSeconds);
      };

      updateTick();
      intervalRef.current = setInterval(updateTick, 1000);
      document.addEventListener('visibilitychange', updateTick);
      window.addEventListener('focus', updateTick);

      return () => {
        if (intervalRef.current) clearInterval(intervalRef.current);
        document.removeEventListener('visibilitychange', updateTick);
        window.removeEventListener('focus', updateTick);
      };
    } else {
      setCurrentSessionSeconds(0);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [status, lastStartTime]);

  // Format seconds to HH:mm:ss
  const formatTime = (secs) => {
    const s = Math.max(0, Math.floor(secs));
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const seconds = s % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  const calculateTotalSeconds = (intervalList) => {
    return (intervalList || []).reduce((acc, it) => acc + getIntervalDurationSeconds(it), 0);
  };

  const computedIntervalsTotal = calculateTotalSeconds(safeIntervals);
  const effectiveTotalSeconds =
    computedIntervalsTotal;
  const grandTotalSeconds = effectiveTotalSeconds + (status === 'running' ? currentSessionSeconds : 0);

  // START / RESUME: 1-Tap instant response
  const handleStart = () => {
    if (status === 'running') return;
    const nowIso = new Date().toISOString();
    const nextTimer = {
      ...timerData,
      status: 'running',
      totalSeconds: effectiveTotalSeconds,
      lastStartTime: nowIso,
      intervals: safeIntervals
    };
    onChange(nextTimer, 'running');
  };

  // PAUSE: 1-Tap instant pause, computes exact elapsed time from lastStartTime -> nowIso and adds to total
  const handlePause = () => {
    if (status !== 'running') return;
    const nowIso = new Date().toISOString();
    const sessionDuration = computeLiveElapsedSeconds(lastStartTime, nowIso, currentSessionSeconds);
    const sessionNum = safeIntervals.length + 1;
    const newInterval = {
      id: `interval-${Date.now()}`,
      startTime: lastStartTime || nowIso,
      endTime: nowIso,
      durationSeconds: sessionDuration,
      note: `Phiên #${sessionNum}`
    };

    const updatedIntervals = [newInterval, ...safeIntervals];
    const newTotal = calculateTotalSeconds(updatedIntervals);

    const nextTimer = {
      ...timerData,
      status: 'paused',
      totalSeconds: newTotal,
      lastStartTime: null,
      intervals: updatedIntervals
    };

    onChange(nextTimer, 'paused');
    setJustPausedSessionId(newInterval.id);
  };

  // QUÊN BẤM DỪNG: 1-Tap stops and opens edit modal immediately
  const handlePauseAndEdit = () => {
    if (status !== 'running') return;
    const nowIso = new Date().toISOString();
    const sessionDuration = computeLiveElapsedSeconds(lastStartTime, nowIso, currentSessionSeconds);
    const sessionNum = safeIntervals.length + 1;
    const newInterval = {
      id: `interval-${Date.now()}`,
      startTime: lastStartTime || nowIso,
      endTime: nowIso,
      durationSeconds: sessionDuration,
      note: `Phiên #${sessionNum}`
    };

    const updatedIntervals = [newInterval, ...safeIntervals];
    const newTotal = calculateTotalSeconds(updatedIntervals);

    const nextTimer = {
      ...timerData,
      status: 'paused',
      totalSeconds: newTotal,
      lastStartTime: null,
      intervals: updatedIntervals
    };

    onChange(nextTimer, 'paused');

    // Open edit modal directly
    const h = Math.floor(sessionDuration / 3600);
    const m = Math.floor((sessionDuration % 3600) / 60);
    const s = sessionDuration % 60;
    setEditingSession({
      id: newInterval.id,
      hours: h.toString(),
      minutes: m.toString(),
      seconds: s.toString(),
      note: newInterval.note,
      startTime: newInterval.startTime,
      endTime: newInterval.endTime,
      date: localDate()
    });
  };

  // RESUME
  const handleResume = () => {
    handleStart();
  };

  // STOP / FINISH REACTION: 1-Tap concludes reaction
  const handleStop = () => {
    let updatedIntervals = [...safeIntervals];

    if (status === 'running') {
      const nowIso = new Date().toISOString();
      const sessionDuration = computeLiveElapsedSeconds(lastStartTime, nowIso, currentSessionSeconds);
      const sessionNum = safeIntervals.length + 1;
      updatedIntervals.unshift({
        id: `interval-${Date.now()}`,
        startTime: lastStartTime || nowIso,
        endTime: nowIso,
        durationSeconds: sessionDuration,
        note: `Phiên #${sessionNum} (Kết thúc)`
      });
    }

    const finalTotal = calculateTotalSeconds(updatedIntervals);

    const nextTimer = {
      ...timerData,
      status: 'stopped',
      totalSeconds: finalTotal,
      lastStartTime: null,
      intervals: updatedIntervals
    };

    onChange(nextTimer, 'workup');
  };

  // RESET TIMER
  const handleReset = () => {
    if (window.confirm('Đặt lại toàn bộ thời gian và xoá lịch sử các phiên khuấy?')) {
      onChange(
        {
          ...timerData,
          status: 'idle',
          totalSeconds: 0,
          lastStartTime: null,
          intervals: []
        },
        'draft'
      );
    }
  };

  // DELETE SPECIFIC SESSION
  const handleDeleteSession = (sessionId) => {
    if (window.confirm('Bạn có chắc muốn xoá phiên khuấy này khỏi nhật ký?')) {
      const updatedIntervals = safeIntervals.filter((item) => item.id !== sessionId);
      const newTotal = calculateTotalSeconds(updatedIntervals);
      onChange({
        ...timerData,
        totalSeconds: newTotal,
        intervals: updatedIntervals
      });
      if (justPausedSessionId === sessionId) {
        setJustPausedSessionId(null);
      }
    }
  };

  // START EDITING SESSION
  const handleStartEdit = (session) => {
    const totalSec = getIntervalDurationSeconds(session);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    setEditingSession({
      id: session.id,
      hours: h.toString(),
      minutes: m.toString(),
      seconds: s.toString(),
      note: session.note || '',
      startTime: session.startTime || null,
      endTime: session.endTime || null,
      date: session.observedDate || (session.startTime ? localDate(session.startTime) : localDate())
    });
  };

  // SAVE EDITED SESSION
  const handleSaveEdit = () => {
    if (!editingSession) return;
    const h = parseInt(editingSession.hours, 10) || 0;
    const m = parseInt(editingSession.minutes, 10) || 0;
    const s = parseInt(editingSession.seconds, 10) || 0;
    const newDuration = Math.max(0, h * 3600 + m * 60 + s);

    const updatedIntervals = safeIntervals.map((it) => {
      if (it.id === editingSession.id) {
        return {
          ...it,
          durationSeconds: newDuration,
          durationEdited: true,
          observedDate: editingSession.date,
          correctedAt: new Date().toISOString(),
          note: editingSession.note.trim()
        };
      }
      return it;
    });

    const newTotal = calculateTotalSeconds(updatedIntervals);

    onChange({
      ...timerData,
      totalSeconds: newTotal,
      intervals: updatedIntervals
    });

    setEditingSession(null);
  };

  // SAVE MANUAL ADDED SESSION
  const handleSaveManualAdd = () => {
    const h = parseInt(manualSessionData.hours, 10) || 0;
    const m = parseInt(manualSessionData.minutes, 10) || 0;
    const s = parseInt(manualSessionData.seconds, 10) || 0;
    const durationSeconds = Math.max(0, h * 3600 + m * 60 + s);
    if (!manualSessionData.date) { alert('Chọn ngày thực nghiệm.'); return; }
    const sessionNum = safeIntervals.length + 1;
    const dateIso = new Date(`${manualSessionData.date}T00:00:00`).toISOString();

    const newInterval = {
      id: `interval-${Date.now()}`,
      startTime: dateIso,
      endTime: new Date(Date.parse(dateIso) + durationSeconds * 1000).toISOString(),
      manual: true,
      observedDate: manualSessionData.date,
      durationEdited: true,
      durationSeconds,
      note: manualSessionData.note.trim() || `Phiên #${sessionNum} (Thêm thủ công)`
    };

    const updatedIntervals = [newInterval, ...safeIntervals];
    const newTotal = calculateTotalSeconds(updatedIntervals);

    onChange({
      ...timerData,
      totalSeconds: newTotal,
      intervals: updatedIntervals
    });

    setIsAddModalOpen(false);
    setManualSessionData({
      hours: '1',
      minutes: '0',
      seconds: '0',
      note: '',
      date: localDate()
    });
  };

  // Keydown Listeners for Modals (Esc & Enter)
  const handleSaveEditRef = useRef(handleSaveEdit);
  handleSaveEditRef.current = handleSaveEdit;

  const handleSaveManualAddRef = useRef(handleSaveManualAdd);
  handleSaveManualAddRef.current = handleSaveManualAdd;

  useEffect(() => {
    if (!editingSession && !isAddModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [editingSession, isAddModalOpen]);

  useDialogKeys({
    active: !!editingSession || isAddModalOpen,
    onClose: () => editingSession ? setEditingSession(null) : setIsAddModalOpen(false),
    onConfirm: () => editingSession ? handleSaveEditRef.current() : handleSaveManualAddRef.current()
  });

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden card-print">
      {/* Header */}
      <div className="bg-slate-900 border-b border-slate-800 text-white p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div
          onClick={toggleMainOpen}
          className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1 cursor-pointer select-none"
        >
          <div className="p-2 sm:p-2.5 bg-emerald-600 rounded-2xl shadow-md text-white flex-shrink-0 mt-0.5 sm:mt-0">
            <Timer className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-sm sm:text-lg font-bold text-white leading-snug">
                2. Thời Gian Phản Ứng
              </h2>
              <span className="text-[11px] sm:text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded-full font-mono tabular-nums font-bold whitespace-nowrap flex-shrink-0">
                {formatTime(grandTotalSeconds)}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 line-clamp-1 sm:line-clamp-none">
              Theo dõi thời gian khuấy và lưu lịch sử các phiên phản ứng
            </p>
          </div>
        </div>

        {/* Status Indicator + Collapse Toggle */}
        <div className="flex items-center gap-2 flex-shrink-0 ml-auto">
          {status === 'running' && (
            <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 animate-pulse whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span> Đang đếm giờ
            </span>
          )}
          {status === 'paused' && (
            <span className="bg-amber-500/20 text-amber-300 border border-amber-400/30 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-amber-400"></span> Tạm dừng
            </span>
          )}
          {status === 'stopped' && (
            <span className="bg-slate-800 text-slate-200 border border-slate-700 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap">
              <CheckCircle className="w-3.5 h-3.5 text-emerald-400" /> Đã hoàn tất
            </span>
          )}
          {status === 'idle' && (
            <span className="bg-slate-800 text-slate-400 border border-slate-700 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap">
              Chưa bắt đầu
            </span>
          )}

          <CollapseToggleButton
            isOpen={isMainOpen}
            onToggle={toggleMainOpen}
            controlsId="panel-timer"
            label="Mục 2. Thời Gian Phản Ứng"
            variant="dark"
          />
        </div>
      </div>

      {isMainOpen && (
      <div id="panel-timer" className="p-4 sm:p-6 space-y-6">
        {/* Main Big Digital Clock & Primary Lab Action Buttons */}
        <div className="bg-slate-900 rounded-2xl p-5 sm:p-7 text-white text-center shadow-inner relative overflow-hidden border border-slate-800">
          {/* Subtle grid background */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:2rem_2rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)] opacity-20 pointer-events-none"></div>

          <div className="relative z-10">
            <div className="text-xs uppercase tracking-widest text-slate-400 font-semibold mb-1">
              Tổng thời gian khuấy tích luỹ
            </div>

            {/* Giant Clock display */}
            <div
              className={`font-mono text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-wider my-3 transition-colors ${
                status === 'running'
                  ? 'text-emerald-400 drop-shadow-[0_0_20px_rgba(52,211,153,0.3)] animate-lab-pulse'
                  : status === 'paused'
                  ? 'text-amber-400'
                  : 'text-slate-300'
              }`}
            >
              {formatTime(grandTotalSeconds)}
            </div>

            {/* Current Session Sub-timer & Quick helper */}
            {status === 'running' && (
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                <span className="text-xs sm:text-sm text-emerald-300/90 font-mono font-semibold">
                  Phiên hiện tại: +{formatTime(currentSessionSeconds)}
                </span>
                <span className="text-slate-500 hidden sm:inline">•</span>
                <button
                  type="button"
                  onClick={handlePauseAndEdit}
                  className="text-xs text-amber-300 hover:text-amber-200 underline font-medium cursor-pointer"
                  title="Tạm dừng ngay và chỉnh lại số giờ thực tế"
                >
                  Quên bấm dừng? Dừng & Sửa giờ ngay
                </button>
              </div>
            )}

            {/* Big Action Buttons - 1 Click Responsiveness */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:gap-4 no-print">
              {status === 'idle' && (
                <button
                  type="button"
                  onClick={handleStart}
                  className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-base sm:text-lg px-8 py-3.5 rounded-2xl shadow-lg shadow-emerald-900/40 flex items-center gap-2.5 transition-all transform active:scale-95 cursor-pointer min-h-[56px] min-w-[180px] justify-center"
                >
                  <Play className="w-6 h-6 fill-current" />
                  <span>Bắt đầu</span>
                </button>
              )}

              {status === 'running' && (
                <button
                  type="button"
                  onClick={handlePause}
                  className="bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-amber-950 font-bold text-base sm:text-lg px-8 py-3.5 rounded-2xl shadow-lg shadow-amber-950/40 flex items-center gap-2.5 transition-all transform active:scale-95 cursor-pointer min-h-[56px] min-w-[180px] justify-center"
                >
                  <Pause className="w-6 h-6 fill-current" />
                  <span>Tạm dừng</span>
                </button>
              )}

              {status === 'paused' && (
                <button
                  type="button"
                  onClick={handleResume}
                  className="bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-base sm:text-lg px-8 py-3.5 rounded-2xl shadow-lg shadow-emerald-900/40 flex items-center gap-2.5 transition-all transform active:scale-95 cursor-pointer min-h-[56px] min-w-[180px] justify-center"
                >
                  <Play className="w-6 h-6 fill-current" />
                  <span>Tiếp tục</span>
                </button>
              )}

              {/* Stop & proceed to Workup */}
              {(status === 'running' || status === 'paused') && (
                <button
                  type="button"
                  onClick={handleStop}
                  className="bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white font-semibold text-sm sm:text-base px-6 py-3.5 rounded-2xl shadow-md flex items-center gap-2 transition-all cursor-pointer min-h-[56px]"
                >
                  <CheckCircle className="w-5 h-5 text-indigo-200" />
                  <span>Hoàn tất phản ứng</span>
                </button>
              )}

              {/* Reset Button */}
              {status !== 'idle' && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white p-3.5 rounded-2xl transition-all cursor-pointer min-h-[56px] min-w-[56px] flex items-center justify-center border border-slate-700"
                  title="Đặt lại đồng hồ về 0"
                >
                  <RotateCcw className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Checkpoints / Scheduled Lab Milestones anchored to Reaction Clock */}
        {onAddCheckpoint && (
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 no-print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                  <BellPlus className="w-4 h-4 text-teal-700" />
                  <span>Mốc kiểm tra từ đồng hồ {experimentCode ? `(${experimentCode})` : ''}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Đặt mốc hẹn chấm TLC / quan sát — mở lại web sau khi khóa màn hình vẫn giữ và báo mốc quá hạn
                </p>
              </div>

              {/* 1-Tap Quick Checkpoint Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { min: 10, kind: 'tlc', label: 'Chấm TLC sau 10 phút', btn: '+10p TLC' },
                  { min: 15, kind: 'check', label: 'Kiểm tra phản ứng sau 15 phút', btn: '+15p Kiểm tra' },
                  { min: 30, kind: 'tlc', label: 'Chấm TLC sau 30 phút', btn: '+30p TLC' },
                  { min: 60, kind: 'tlc', label: 'Chấm TLC sau 1 giờ', btn: '+1g TLC' },
                  { min: 120, kind: 'workup', label: 'Kiểm tra kết thúc / Dập PƯ (2 giờ)', btn: '+2g Dập PƯ' }
                ].map((preset) => (
                  <button
                    key={preset.btn}
                    type="button"
                    onClick={() =>
                      onAddCheckpoint({
                        kind: preset.kind,
                        offsetMinutes: preset.min,
                        label: preset.label
                      })
                    }
                    className="bg-white hover:bg-teal-50 text-teal-900 border border-teal-200 px-3 py-1.5 rounded-xl text-xs font-mono tabular-nums font-bold min-h-[40px] cursor-pointer transition-colors"
                  >
                    {preset.btn}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Checkpoint Input Row */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={customChkLabel}
                onChange={(e) => setCustomChkLabel(e.target.value)}
                placeholder="Nội dung mốc hẹn (VD: Nhỏ thêm 0.5 mL Ac2O / Chấm TLC hệ 3:1)..."
                className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm min-h-[44px]"
              />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="2880"
                  value={customChkMinutes}
                  onChange={(e) => setCustomChkMinutes(e.target.value)}
                  className="w-20 bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-mono tabular-nums font-bold text-center min-h-[44px]"
                  title="Số phút hẹn"
                />
                <span className="text-xs text-slate-600 font-medium">phút</span>
                <button
                  type="button"
                  onClick={() => {
                    const mins = Math.max(1, Number(customChkMinutes) || 30);
                    onAddCheckpoint({
                      kind: 'tlc',
                      offsetMinutes: mins,
                      label: customChkLabel.trim() || `Kiểm tra phản ứng (${mins} phút)`
                    });
                    setCustomChkLabel('');
                  }}
                  className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl min-h-[44px] cursor-pointer whitespace-nowrap"
                >
                  + Đặt mốc
                </button>
              </div>
            </div>

            {/* Active / Pending Checkpoints */}
            {Array.isArray(checkpoints) &&
              checkpoints.filter((c) => !c.completedAt).length > 0 && (
                <div className="space-y-2 pt-1">
                  {checkpoints
                    .filter((c) => !c.completedAt)
                    .map((chk) => {
                      const ev = evaluateCheckpoint(chk, timerData, chkTickNow);
                      const tone = ev.isOverdue
                        ? 'bg-rose-100 border-rose-300 text-rose-950'
                        : ev.isDueSoon
                        ? 'bg-amber-100 border-amber-300 text-amber-950'
                        : 'bg-white border-slate-200 text-slate-900';
                      const labelTime = ev.isOverdue
                        ? `Quá hạn ${formatRelativeCountdown(ev.overdueSeconds)}`
                        : ev.state === 'paused'
                        ? `Đang tạm dừng (còn ${formatRelativeCountdown(ev.remainingSeconds)})`
                        : `Còn ${formatRelativeCountdown(ev.remainingSeconds)}`;

                      return (
                        <div
                          key={chk.id}
                          className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${tone}`}
                        >
                          <div className="min-w-0">
                            <span className="font-bold block">{chk.label}</span>
                            <span className="font-mono tabular-nums font-extrabold text-[11px] block mt-0.5">
                              {labelTime}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onCompleteCheckpoint?.(chk.id)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold min-h-[40px] flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Đã xong</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveCheckpoint?.(chk.id)}
                              className="p-2 text-slate-500 hover:text-rose-800 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                              title="Xóa mốc hẹn"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
          </div>
        )}

        {/* Reaction Parameters Bar: Nhiệt độ, Tốc độ khuấy */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl">
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-1.5">
              <Thermometer className="w-4 h-4 text-rose-500" /> Nhiệt độ phản ứng (°C):
            </label>
            <input
              type="text"
              value={temperature || ''}
              onChange={(e) => onChange({ ...timerData, temperature: e.target.value })}
              placeholder="VD: Bể đá 0 - 5°C, Hồi lưu 80°C, RT (28°C)..."
              className="w-full bg-white border border-slate-300 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium focus:ring-1 focus:ring-indigo-500 focus:outline-none min-h-[44px]"
            />
          </div>

          <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl">
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-1.5">
              <RotateCw className="w-4 h-4 text-indigo-500" /> Tốc độ khuấy từ:
            </label>
            <input
              type="text"
              value={stirringSpeed || ''}
              onChange={(e) => onChange({ ...timerData, stirringSpeed: e.target.value })}
              placeholder="VD: 500 - 600 rpm, khuấy đều tạo phễu sâu..."
              className="w-full bg-white border border-slate-300 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium focus:ring-1 focus:ring-indigo-500 focus:outline-none min-h-[44px]"
            />
          </div>
        </div>

        {/* Reaction Sessions History (Lịch sử các phiên khuấy) */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div
              onClick={toggleHistoryOpen}
              className="cursor-pointer select-none min-w-0 flex-1"
            >
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <History className="w-4 h-4 text-indigo-600" />
                Lịch sử các phiên khuấy ({safeIntervals.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tổng cộng: <strong className="font-mono tabular-nums text-indigo-700 font-bold">{formatTime(effectiveTotalSeconds)}</strong> • Bạn có thể sửa giờ hoặc thêm/xoá phiên nếu quên bấm dừng
              </p>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {/* Button Add Manual Session */}
              <button
                type="button"
                onClick={() => setIsAddModalOpen(true)}
                className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer min-h-[44px] no-print"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm phiên thủ công</span>
              </button>

              <CollapseToggleButton
                isOpen={isHistoryOpen}
                onToggle={toggleHistoryOpen}
                controlsId="panel-timer-history"
                label="Lịch sử các phiên khuấy"
                variant="light"
              />
            </div>
          </div>

          {isHistoryOpen && (
            <div id="panel-timer-history">

          {safeIntervals.length > 0 ? (
            <div className="space-y-2.5">
              {safeIntervals.map((session, index) => {
                const sessionNum = safeIntervals.length - index;
                const startStr = session.startTime
                  ? new Date(session.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                  : '--:--';
                const endStr = session.endTime
                  ? new Date(session.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                  : '--:--';
                const dateStr = session.observedDate || (session.startTime ? new Date(session.startTime).toLocaleDateString('vi-VN') : 'Không có mốc giờ gốc');
                const isRecentlyPaused = justPausedSessionId === session.id;
                const effectiveDuration = getIntervalDurationSeconds(session);

                return (
                  <div
                    key={session.id || index}
                    className={`p-3 rounded-xl border text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                      isRecentlyPaused
                        ? 'bg-amber-50/70 border-amber-300 ring-1 ring-amber-300'
                        : 'bg-slate-50 hover:bg-slate-100/70 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-2.5 flex-1">
                      <span className="bg-indigo-100 text-indigo-800 font-bold px-2 py-1 rounded text-xs font-mono flex-shrink-0">
                        Phiên #{sessionNum}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-800 flex items-center gap-2 flex-wrap">
                          <span>{session.note || 'Phiên khuấy phản ứng'}</span>
                          {isRecentlyPaused && (
                            <span className="text-[10px] bg-amber-200 text-amber-900 font-bold px-1.5 py-0.5 rounded">
                              Vừa tạm dừng
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 text-xs mt-0.5">
                          {dateStr} • {startStr} ➔ {endStr}
                          {session.durationEdited && <span> · thời lượng đã hiệu chỉnh; giờ gốc giữ để đối chiếu</span>}
                          {session.manual && <span> · thủ công, mốc 00:00 quy ước</span>}
                        </div>
                      </div>
                    </div>

                    {/* Time & Action buttons */}
                    <div className="flex items-center gap-2 self-end sm:self-center flex-shrink-0">
                      <div className="font-mono font-bold text-indigo-700 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs sm:text-sm">
                        +{formatTime(effectiveDuration)}
                      </div>

                      {/* Edit Button */}
                      <button
                        type="button"
                        onClick={() => handleStartEdit(session)}
                        className="bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-300 px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer min-h-[36px]"
                        title="Chỉnh sửa số giờ/phút hoặc ghi chú"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Sửa</span>
                      </button>

                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(session.id)}
                        className="bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 hover:border-rose-300 p-1.5 rounded-lg transition-all cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
                        title="Xoá phiên khuấy này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-6 border-2 border-dashed border-slate-200 rounded-xl text-slate-400 text-xs space-y-1">
              <div>Chưa có phiên khuấy nào được ghi nhận.</div>
              <div className="text-slate-500">
                Nhấn <strong>Bắt đầu</strong> để bấm giờ trực tiếp, hoặc nhấn <strong>Thêm phiên thủ công</strong> nếu đã khuấy trước đó.
              </div>
            </div>
          )}
            </div>
          )}
        </div>
      </div>
      )}

      {/* MODAL: CHỈNH SỬA PHIÊN KHUẤY (Điều chỉnh khi quên bấm dừng) */}
      {editingSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => setEditingSession(null)}
          />
          <div className="relative z-10 bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-indigo-600">
                <div className="p-2 bg-indigo-100 rounded-xl">
                  <Edit3 className="w-5 h-5 text-indigo-700" />
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg text-slate-900">
                    Chỉnh Sửa Giờ Phiên Khuấy
                  </h3>
                  <p className="text-xs text-slate-500">
                    Điều chỉnh lại thời gian thực tế nếu bạn quên bấm dừng
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingSession(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Time inputs: Hours, Minutes, Seconds */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700 block">
                  Thời lượng khuấy thực tế của phiên này:
                </label>
                {editingSession.startTime &&
                  editingSession.endTime &&
                  new Date(editingSession.endTime).getTime() > new Date(editingSession.startTime).getTime() + 1000 && (
                    <button
                      type="button"
                      onClick={() => {
                        const diffSec = Math.max(
                          1,
                          Math.floor(
                            (new Date(editingSession.endTime).getTime() -
                              new Date(editingSession.startTime).getTime()) /
                              1000
                          )
                        );
                        setEditingSession({
                          ...editingSession,
                          hours: String(Math.floor(diffSec / 3600)),
                          minutes: String(Math.floor((diffSec % 3600) / 60)),
                          seconds: String(diffSec % 60)
                        });
                      }}
                      className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-1 rounded-lg cursor-pointer transition-colors"
                      title="Tự động lấy hiệu số từ thời điểm Bắt đầu đến Kết thúc"
                    >
                      Tính từ mốc giờ ({new Date(editingSession.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ➔ {new Date(editingSession.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })})
                    </button>
                  )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Số giờ:
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="999"
                    value={editingSession.hours}
                    onChange={(e) =>
                      setEditingSession({ ...editingSession, hours: e.target.value })
                    }
                    className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                    autoFocus
                  />
                  <span className="text-[10px] text-slate-400 block mt-0.5">Giờ (h)</span>
                </div>

                <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Số phút:
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={editingSession.minutes}
                    onChange={(e) =>
                      setEditingSession({ ...editingSession, minutes: e.target.value })
                    }
                    className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-400 block mt-0.5">Phút (m)</span>
                </div>

                <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Số giây:
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={editingSession.seconds}
                    onChange={(e) =>
                      setEditingSession({ ...editingSession, seconds: e.target.value })
                    }
                    className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-400 block mt-0.5">Giây (s)</span>
                </div>
              </div>

              {/* Total preview */}
              <div className="bg-indigo-50 text-indigo-900 border border-indigo-200 px-3 py-2 rounded-xl text-xs flex items-center justify-between">
                <span>Thời gian quy đổi:</span>
                <span className="font-mono font-bold text-sm">
                  {formatTime(
                    (parseInt(editingSession.hours, 10) || 0) * 3600 +
                      (parseInt(editingSession.minutes, 10) || 0) * 60 +
                      (parseInt(editingSession.seconds, 10) || 0)
                  )}
                </span>
              </div>
            </div>

            {/* Note input */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Ghi chú phiên / Lý do chỉnh sửa:
              </label>
              <input
                type="text"
                value={editingSession.note}
                onChange={(e) =>
                  setEditingSession({ ...editingSession, note: e.target.value })
                }
                placeholder="VD: Quên bấm dừng, chỉnh lại 2h30m; Khuấy hồi lưu 80°C..."
                spellCheck={false}
                autoCorrect="off"
                className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingSession(null)}
                className="px-4 py-2.5 rounded-xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-medium min-h-[44px]"
              >
                Hủy (Esc)
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="px-5 py-2.5 rounded-xl text-xs sm:text-sm bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md min-h-[44px] flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>Lưu thay đổi (Enter)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: THÊM PHIÊN KHUẤY THỦ CÔNG */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => setIsAddModalOpen(false)}
          />
          <div className="relative z-10 bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-indigo-600">
                <div className="p-2 bg-indigo-100 rounded-xl">
                  <PlusCircle className="w-5 h-5 text-indigo-700" />
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg text-slate-900">
                    Thêm Phiên Khuấy Thủ Công
                  </h3>
                  <p className="text-xs text-slate-500">
                    Dành cho các phiên đã khuấy trước đó hoặc quên bấm giờ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Inputs: Date & Duration */}
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Ngày thực hiện phiên:
                </label>
                <input
                  type="date"
                  value={manualSessionData.date}
                  onChange={(e) =>
                    setManualSessionData({ ...manualSessionData, date: e.target.value })
                  }
                  className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Thời lượng khuấy:
                </label>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                      Số giờ:
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="999"
                      value={manualSessionData.hours}
                      onChange={(e) =>
                        setManualSessionData({ ...manualSessionData, hours: e.target.value })
                      }
                      className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                      autoFocus
                    />
                    <span className="text-[10px] text-slate-400 block mt-0.5">Giờ (h)</span>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                      Số phút:
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={manualSessionData.minutes}
                      onChange={(e) =>
                        setManualSessionData({ ...manualSessionData, minutes: e.target.value })
                      }
                      className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                    />
                    <span className="text-[10px] text-slate-400 block mt-0.5">Phút (m)</span>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                      Số giây:
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={manualSessionData.seconds}
                      onChange={(e) =>
                        setManualSessionData({ ...manualSessionData, seconds: e.target.value })
                      }
                      className="w-full h-11 leading-normal text-center font-mono font-bold text-lg bg-white border border-slate-300 focus:border-indigo-500 rounded-lg p-1.5 focus:outline-none"
                    />
                    <span className="text-[10px] text-slate-400 block mt-0.5">Giây (s)</span>
                  </div>
                </div>
              </div>

              {/* Note input */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Ghi chú phiên:
                </label>
                <input
                  type="text"
                  value={manualSessionData.note}
                  onChange={(e) =>
                    setManualSessionData({ ...manualSessionData, note: e.target.value })
                  }
                  placeholder="VD: Khuấy cách thủy 60°C qua đêm; Bổ sung thêm chất phản ứng..."
                  spellCheck={false}
                  autoCorrect="off"
                  className="w-full h-11 leading-normal bg-slate-50 border border-slate-300 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs sm:text-sm focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="px-4 py-2.5 rounded-xl text-xs sm:text-sm text-slate-600 hover:bg-slate-100 font-medium min-h-[44px]"
              >
                Hủy (Esc)
              </button>
              <button
                type="button"
                onClick={handleSaveManualAdd}
                className="px-5 py-2.5 rounded-xl text-xs sm:text-sm bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md min-h-[44px] flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm phiên (Enter)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
