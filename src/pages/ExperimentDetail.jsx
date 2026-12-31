import { useAuth } from '../context/AuthContext';
import { readAccountResumeMap, writeExperimentResumeState, resolveSafeExperimentResume, isUserActivelyTypingInField } from '../hooks/useResumeProgress';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { formatDecimal } from '../domain/display.js';
import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Save,
  CheckCircle2,
  Calendar,
  User,
  Building,
  Beaker,
  Scale,
  Timer,
  Layers,
  Waves,
  Filter,
  Printer,
  Copy,
  FlaskConical,
  LayoutList,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Trash2,
  RotateCcw,
  Pin,
  QrCode
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDevice } from '../context/DeviceContext';
import { useBulkCollapseController, setPersistedCollapseValue } from '../hooks/usePersistedCollapse';
import { ExperimentSyncBadge } from '../components/ExperimentSyncBadge.jsx';
import { SampleRegistryPanel } from '../components/SampleRegistryPanel.jsx';
import { ApparatusPreparation } from '../components/ApparatusPreparation';
import { StoichiometryTable, parseDecimal } from '../components/StoichiometryTable';
import { ReactionTimer } from '../components/ReactionTimer';
import { TLCTracker } from '../components/TLCTracker';
import { WorkupSection } from '../components/WorkupSection';
import { ColumnFractionManager } from '../components/ColumnFractionManager';
import { MedChemTools } from '../components/MedChemTools';
import { ProductPuritySection } from '../components/ProductPuritySection.jsx';
import { REPORT_SECTIONS } from '../domain/report.js';
import { ExperimentReport } from '../components/ExperimentReport';

const WORKFLOW_STAGES = [
  {
    id: 'apparatus',
    sectionId: 'section-apparatus',
    shortLabel: 'Dụng cụ',
    fullLabel: '0. Chuẩn bị dụng cụ',
    icon: FlaskConical,
    accent: 'text-teal-400',
    activeBg: 'bg-teal-600 text-white'
  },
  {
    id: 'stoichiometry',
    sectionId: 'section-stoichiometry',
    shortLabel: 'Cân đong',
    fullLabel: '1. Bảng cân đong',
    icon: Scale,
    accent: 'text-teal-400',
    activeBg: 'bg-teal-600 text-white'
  },
  {
    id: 'timer',
    sectionId: 'section-timer',
    shortLabel: 'Bấm giờ',
    fullLabel: '2. Thời gian phản ứng',
    icon: Timer,
    accent: 'text-emerald-400',
    activeBg: 'bg-emerald-600 text-white'
  },
  {
    id: 'tlc',
    sectionId: 'section-tlc',
    shortLabel: 'TLC',
    fullLabel: '3. Sắc ký bản mỏng',
    icon: Layers,
    accent: 'text-sky-400',
    activeBg: 'bg-sky-600 text-white'
  },
  {
    id: 'workup',
    sectionId: 'section-workup',
    shortLabel: 'Xử lý',
    fullLabel: '4. Xử lý & Cô quay',
    icon: Waves,
    accent: 'text-blue-400',
    activeBg: 'bg-blue-600 text-white'
  },
  {
    id: 'column',
    sectionId: 'section-column',
    shortLabel: 'Sắc ký cột',
    fullLabel: '5. Cột & Hiệu suất',
    icon: Filter,
    accent: 'text-amber-400',
    activeBg: 'bg-amber-600 text-white'
  }
];

export const ExperimentDetail = ({
  onBackToDashboard,
  launchIntent = null,
  onClearLaunchIntent
}) => {
  const {
    addExperimentsToToday, openReactionMatrixModal, openScaleModal, archiveExperiments, unarchiveExperiments,
    activeExperiment,
    updateExperiment: saveRecord, syncNow,
    duplicateExperiment,
    restoreExperiment,
    permanentlyDeleteExperiment,
    isSyncing,
    savingIdsSet,
    openConflictDialog,
    togglePinExperiment,
    addExperimentCheckpoint,
    completeExperimentCheckpoint,
    removeExperimentCheckpoint,
    createExperimentSample
  } = useExperiment();

  const { currentUser } = useAuth();
  const { deviceType, isIPhone, isIPad, isMac } = useDevice();
  const {
    areAllMainExpanded,
    areAllMainCollapsed,
    collapseAll,
    expandAll
  } = useBulkCollapseController(activeExperiment?.id);

  const [saveToast, setSaveToast] = useState(false);
  const [sampleCreatedToast, setSampleCreatedToast] = useState(null);
  const [sampleCreateError, setSampleCreateError] = useState('');
  const [activeNav, setActiveNav] = useState('stoichiometry');
  const [tlcAutoOpenToken, setTlcAutoOpenToken] = useState(null);
  // viewMode: 'all' (full scroll) | 'focus' (single step focus - great for iPad & iPhone)
  const [viewMode, setViewMode] = useState('all');

  const uid = currentUser?.uid;
  const id = activeExperiment?.id;
  const remember = patch => writeExperimentResumeState(uid, id, patch, {deviceType});
  useEffect(() => {
    if (!id || activeExperiment._summaryOnly) return;
    const saved = resolveSafeExperimentResume(activeExperiment, readAccountResumeMap(uid,deviceType)[id]);
    if (!saved || (launchIntent && !launchIntent.restoreScroll)) return;
    setViewMode(saved.viewMode);
    setActiveNav(saved.activeNav);
    const timer = setTimeout(() => {
      if (isUserActivelyTypingInField()) return;
      const tube = document.getElementById('tube-'+saved.validFractionNumber);
      if (tube) tube.scrollIntoView({block:'center'});
      else if (saved.fallbackToPurification || saved.validFractionNumber)
        document.getElementById('section-column')?.scrollIntoView();
      else window.scrollTo(0,saved.scrollY);
    },100);
    return () => clearTimeout(timer);
  }, [id,uid,deviceType,activeExperiment?._summaryOnly]);
  useEffect(() => {
    if (!id || activeExperiment._summaryOnly) return;
    let timer;
    const save = () => remember({activeNav,viewMode,scrollY:window.scrollY,
      ...(activeNav !== 'column' ? {lastFractionNumber:null} : {})});
    const scroll = () => { clearTimeout(timer); timer=setTimeout(save,250); };
    window.addEventListener('scroll',scroll);
    window.addEventListener('pagehide',save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll',scroll);
      window.removeEventListener('pagehide',save);
    };
  }, [id,uid,deviceType,viewMode,activeNav,activeExperiment?._summaryOnly]);

  // Execute direct 1-tap launch intents from "Hôm nay ở lab" (e.g. jump straight to TLC capture!)
  useEffect(() => {
    if (!launchIntent || !activeExperiment?.id) return;
    const targetStage = launchIntent.stage || 'stoichiometry';
    setActiveNav(targetStage);
    setPersistedCollapseValue(activeExperiment.id, targetStage, true);
    if (launchIntent.openAddTlc) {
      setTlcAutoOpenToken(launchIntent.token || Date.now());
    }
    const stageMeta = WORKFLOW_STAGES.find((s) => s.id === targetStage);
    if (stageMeta && !launchIntent.restoreScroll) {
      setTimeout(() => {
        if (isUserActivelyTypingInField()) return;
        document.getElementById(stageMeta.sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
    onClearLaunchIntent?.();
  }, [launchIntent, activeExperiment?.id]);
  const [printFull, setPrintFull] = useState(false);
  const [reportPreview, setReportPreview] = useState(false);
  const [reportOptions, setReportOptions] = useState(false);
  const [reportSections, setReportSections] = useState(['chemicals', 'results', 'purity']);
  useDialogKeys({
    active: reportOptions || reportPreview,
    onClose: () => reportOptions ? setReportOptions(false) : setReportPreview(false),
    onConfirm: reportOptions && reportSections.length ? () => { setPrintFull(true); setReportOptions(false); setReportPreview(true); } : undefined
  });
  useEffect(() => { if (reportOptions) document.getElementById('report-options-dialog')?.focus(); }, [reportOptions]);
  const handlePrint = (full) => { if (full) { setReportOptions(true); return; } setPrintFull(full); setTimeout(() => window.print(), 100); };

  // Mini live timer calculation
  const [runningSeconds, setRunningSeconds] = useState(0);

  useEffect(() => {
    let interval = null;
    if (activeExperiment?.reactionTimer?.status === 'running') {
      const start = activeExperiment.reactionTimer.lastStartTime
        ? new Date(activeExperiment.reactionTimer.lastStartTime).getTime()
        : Date.now();

      const updateTick = () => {
        const diff = Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
        setRunningSeconds(diff);
      };

      updateTick();
      interval = setInterval(updateTick, 1000);
      document.addEventListener('visibilitychange', updateTick);
      window.addEventListener('focus', updateTick);

      return () => {
        if (interval) clearInterval(interval);
        document.removeEventListener('visibilitychange', updateTick);
        window.removeEventListener('focus', updateTick);
      };
    } else {
      setRunningSeconds(0);
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [activeExperiment?.reactionTimer?.status, activeExperiment?.reactionTimer?.lastStartTime]);

  const formatTime = (secs) => {
    const s = Math.max(0, Math.floor(secs));
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const seconds = s % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  const timerIntervalsList = Array.isArray(activeExperiment?.reactionTimer?.intervals)
    ? activeExperiment.reactionTimer.intervals
    : activeExperiment?.reactionTimer?.intervals &&
      typeof activeExperiment.reactionTimer.intervals === 'object'
    ? Object.values(activeExperiment.reactionTimer.intervals)
    : [];
  const intervalsSumSeconds = timerIntervalsList.reduce(
    (acc, it) => acc + (Number(it?.durationSeconds) || 0),
    0
  );
  const baseTotalSeconds = intervalsSumSeconds;
  const totalCurrentTimer =
    baseTotalSeconds +
    (activeExperiment?.reactionTimer?.status === 'running' ? runningSeconds : 0);

  if (!activeExperiment) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <Beaker className="w-12 h-12 text-slate-300 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-700">Chưa chọn thí nghiệm nào</h3>
        <button
          onClick={onBackToDashboard}
          className="mt-4 bg-teal-600 text-white px-5 py-2.5 rounded-2xl text-sm font-semibold shadow-md cursor-pointer"
        >
          Quay lại danh sách
        </button>
      </div>
    );
  }

  if (activeExperiment._summaryOnly) {
    return <div role="status" className="p-6 text-center">
      Đang tải hồ sơ đầy đủ và ảnh TLC của {activeExperiment.code}…
      <button onClick={syncNow} className="m-2 p-3 text-teal-800">Thử đồng bộ lại</button>
      <button onClick={onBackToDashboard} className="p-3">Trang chủ</button>
    </div>;
  }

  const updateExperiment = (recordId, fields, options) =>
    saveRecord(recordId, fields, {formBase:activeExperiment, ...options});

  // Handlers for updating each section
  const handleMetaChange = (field, value) => {
    return updateExperiment(activeExperiment.id, { [field]: value });
  };

  const handleTargetChange = (field, value) => {
    return updateExperiment(activeExperiment.id, {
      targetMolecule: {
        ...activeExperiment.targetMolecule,
        [field]: value
      }
    });
  };

  const handleEquipmentChange = (newEquipment) => {
    return updateExperiment(activeExperiment.id, {
      equipment: newEquipment
    });
  };

  const handleStoichiometryChange = (newReagents) => {
    return updateExperiment(activeExperiment.id, {
      stoichiometry: newReagents
    });
  };

  const handleTimerChange = (newTimerData, newStatus) => {
    const patch = {
      reactionTimer: newTimerData
    };
    if (newStatus && newStatus !== activeExperiment.status) {
      patch.status = newStatus;
    }
    return updateExperiment(activeExperiment.id, patch);
  };

  const handleStatusChange = (newStatus) => {
    return updateExperiment(activeExperiment.id, {
      status: newStatus
    });
  };

  const handleTlcChange = (newTlcList, options) => {
    return updateExperiment(activeExperiment.id, {
      tlcTimeline: newTlcList
    }, options);
  };

  const handleWorkupChange = (newWorkupData) => {
    return updateExperiment(activeExperiment.id, {
      workup: newWorkupData
    });
  };

  const handleColumnChange = (newColumnData) => {
    return updateExperiment(activeExperiment.id, {
      columnAndYield: newColumnData
    });
  };

  const handleUnitsChange = (newUnits, convertedReagents) => {
    const oldMassUnit = activeExperiment.units?.mass || 'g';
    const newMassUnit = newUnits?.mass || 'g';

    if (oldMassUnit === newMassUnit) {
      updateExperiment(activeExperiment.id, {
        units: newUnits,
        ...(convertedReagents ? { stoichiometry: convertedReagents } : {})
      });
      return;
    }

    const factor = newMassUnit === 'mg' ? 1000 : 0.001;

    let updatedWorkup = activeExperiment.workup;
    if (updatedWorkup) {
      const updatedCrudeTubes = (updatedWorkup.crudeTubes || []).map((t) => {
        const tare = parseDecimal(t.tareMass);
        const gross = parseDecimal(t.grossMass);
        const crude = t.crudeMass ? parseDecimal(t.crudeMass) : 0;
        return {
          ...t,
          tareMass: tare > 0 ? String(tare * factor) : t.tareMass,
          grossMass: gross > 0 ? String(gross * factor) : t.grossMass,
          crudeMass: crude > 0 ? crude * factor : 0
        };
      });
      const oldCrude = parseDecimal(updatedWorkup.crudeMass);
      updatedWorkup = {
        ...updatedWorkup,
        crudeTubes: updatedCrudeTubes,
        crudeMass: oldCrude > 0 ? oldCrude * factor : updatedWorkup.crudeMass
      };
    }

    let updatedColumn = activeExperiment.columnAndYield;
    if (updatedColumn?.eppendorfYield) {
      const updatedTubes = (updatedColumn.eppendorfYield.tubes || []).map((t) => {
        const tare = parseDecimal(t.tareMass);
        const gross = parseDecimal(t.grossMass);
        const prod = t.productMass ? parseDecimal(t.productMass) : 0;
        return {
          ...t,
          tareMass: tare > 0 ? String(tare * factor) : t.tareMass,
          grossMass: gross > 0 ? String(gross * factor) : t.grossMass,
          productMass: prod > 0 ? prod * factor : 0
        };
      });
      const oldProd = parseDecimal(updatedColumn.eppendorfYield.productMass);
      const oldByprod = parseDecimal(updatedColumn.eppendorfYield.byproductMass);
      const oldTheo = parseDecimal(updatedColumn.eppendorfYield.theoreticalYield);
      updatedColumn = {
        ...updatedColumn,
        eppendorfYield: {
          ...updatedColumn.eppendorfYield,
          tubes: updatedTubes,
          productMass: oldProd > 0 ? oldProd * factor : updatedColumn.eppendorfYield.productMass,
          byproductMass: oldByprod > 0 ? oldByprod * factor : (updatedColumn.eppendorfYield.byproductMass || 0),
          theoreticalYield: oldTheo > 0 ? oldTheo * factor : updatedColumn.eppendorfYield.theoreticalYield
        }
      };
    }

    updateExperiment(activeExperiment.id, {
      units: newUnits,
      ...(convertedReagents ? { stoichiometry: convertedReagents } : {}),
      ...(updatedWorkup ? { workup: updatedWorkup } : {}),
      ...(updatedColumn ? { columnAndYield: updatedColumn } : {})
    });
  };

  // Summary metrics for badges
  const equipmentList = activeExperiment.equipment || [];
  const readyEquipCount = equipmentList.filter((item) => item.checked || item.prepared).length;
  const activeReagentCount = (activeExperiment.stoichiometry || []).filter(
    (r) => r.type !== 'base_acid' && r.type !== 'solvent'
  ).length;
  const tlcCount = (activeExperiment.tlcTimeline || []).length;
  const crudeMassVal = parseDecimal(activeExperiment.workup?.crudeMass);
  const yieldPctVal = activeExperiment.columnAndYield?.eppendorfYield?.yieldPercent;
  const massUnit = activeExperiment.units?.mass || 'g';

  const getStageBadgeText = (stageId) => {
    switch (stageId) {
      case 'apparatus':
        return equipmentList.length > 0 ? `${readyEquipCount}/${equipmentList.length}` : '0';
      case 'stoichiometry':
        return `${activeReagentCount} chất`;
      case 'timer':
        return totalCurrentTimer > 0 ? formatTime(totalCurrentTimer) : '00:00';
      case 'tlc':
        return `${tlcCount} bản`;
      case 'workup':
        return crudeMassVal > 0 ? `${formatDecimal(crudeMassVal)}${massUnit}` : '--';
      case 'column':
        return yieldPctVal > 0 ? `${formatDecimal(yieldPctVal)}%` : '--';
      default:
        return '';
    }
  };

  // Find limiting reagent moles & target MW for yield calculation (only among active reactants)
  const activeReagents = (activeExperiment.stoichiometry || []).filter(
    (r) => r.type !== 'base_acid' && r.type !== 'solvent'
  );
  const limitingReagent =
    activeReagents.find((r) => r.isLimiting) ||
    activeReagents[0];
  const limitingMoles = limitingReagent
    ? parseFloat(String(limitingReagent.moles).replace(',', '.')) || 0
    : 0;
  const targetMW =
    parseFloat(String(activeExperiment.targetMolecule?.molecularWeight).replace(',', '.')) || 0;

  const handleManualSave = async () => {
    const result = await updateExperiment(activeExperiment.id, {});
    if (!result?.success || result.pending) return;
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2500);
  };

  const handleQuickCreateSample = async (opts = {}) => {
    if (!activeExperiment?.id || !createExperimentSample) return;
    setSampleCreateError('');
    setSampleCreatedToast(null);
    try {
      const { sample, pending } = await createExperimentSample(activeExperiment.id, opts);
      setPersistedCollapseValue(activeExperiment.id, 'samples', true);
      setSampleCreatedToast({ ...sample, pending });
      setTimeout(() => setSampleCreatedToast(null), 5000);
    } catch (error) {
      setSampleCreateError(error?.message || 'Không lưu được mẫu.');
    }
  };

  const handleStageSelect = (sectionId, navName) => {
    remember({activeNav:navName,viewMode,lastFractionNumber:null});
    setActiveNav(navName);
    if (viewMode === 'all') {
      setTimeout(() => {
        const element = document.getElementById(sectionId);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 20);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const currentStageIndex = WORKFLOW_STAGES.findIndex((s) => s.id === activeNav);
  const prevStage = currentStageIndex > 0 ? WORKFLOW_STAGES[currentStageIndex - 1] : null;
  const nextStage =
    currentStageIndex < WORKFLOW_STAGES.length - 1
      ? WORKFLOW_STAGES[currentStageIndex + 1]
      : null;

  // Helper to render the 6 modules (all at once or focused single stage)
  const renderModules = () => (
    <div className="space-y-4 sm:space-y-6">
      {activeExperiment.inTrash && (
        <div className="bg-rose-50 border border-rose-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print shadow-xs">
          <div className="flex items-center gap-2.5 text-rose-900">
            <Trash2 className="w-5 h-5 text-rose-600 flex-shrink-0" />
            <div className="text-xs sm:text-sm">
              <span className="font-bold">Dự án này đang nằm trong Thùng rác.</span>{' '}
              <span>Bạn có thể xem lại nội dung hoặc khôi phục về danh sách dự án chính.</span>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => restoreExperiment(activeExperiment.id)}
              className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Khôi phục dự án</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                if (
                  window.confirm(
                    `Xóa vĩnh viễn dự án "${activeExperiment.code}: ${activeExperiment.title}" khỏi cơ sở dữ liệu đám mây?\n\nHành động này không thể hoàn tác!`
                  )
                ) {
                  await permanentlyDeleteExperiment(activeExperiment.id);
                  onBackToDashboard?.();
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa vĩnh viễn</span>
            </button>
          </div>
        </div>
      )}

      {/* Compact Project / Series / Next Action & Per-Experiment Save Status Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 shadow-2xs space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ExperimentSyncBadge
              experiment={activeExperiment}
              isSavingNow={savingIdsSet?.has(activeExperiment.id)}
              onOpenConflict={openConflictDialog}
            />
            {activeExperiment.templateSource?.version && (
              <span className="text-[11px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 px-2.5 py-1 rounded-full">
                Mẫu v{activeExperiment.templateSource.version}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPersistedCollapseValue(activeExperiment.id, 'samples', true);
                if (viewMode === 'focus') setActiveNav('column');
                setTimeout(() => {
                  document.getElementById('section-samples')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 40);
              }}
              className="px-3 py-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer transition-colors"
              title="Mở Sổ mẫu truy xuất & Nhãn QR của phản ứng này"
            >
              <QrCode className="w-3.5 h-3.5 text-teal-700" />
              <span>Sổ mẫu & QR ({(activeExperiment.samples || []).length})</span>
            </button>

            <button
              type="button"
              onClick={() => togglePinExperiment(activeExperiment.id)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer transition-colors ${
                activeExperiment.pinned
                  ? 'bg-teal-600 text-white border-teal-700'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title="Ghim phản ứng này lên đầu màn hình Hôm nay ở lab"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{activeExperiment.pinned ? 'Đã ghim trực bàn' : 'Ghim trực bàn'}</span>
            </button>

            <button
              type="button"
              onClick={() => duplicateExperiment(activeExperiment.id)}
              className="px-3 py-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-bold flex items-center gap-1.5 min-h-[40px] cursor-pointer transition-colors"
              title="Tạo lần chạy mới hoặc loạt A/B/C từ phản ứng này"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Tạo từ mẫu / A-B-C</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
          <input
            type="text"
            value={activeExperiment.projectName || ''}
            onChange={(e) => handleMetaChange('projectName', e.target.value)}
            placeholder="Dự án (VD: Kháng viêm Coumarin)..."
            className="bg-slate-50 focus:bg-white border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 focus:outline-none min-h-[42px]"
          />
          <input
            type="text"
            value={activeExperiment.seriesName || ''}
            onChange={(e) => {
              const val = e.target.value;
              updateExperiment(activeExperiment.id, {
                seriesName: val,
                seriesId: val.trim()
                  ? activeExperiment.seriesId || `SER-${activeExperiment.id.slice(-6)}`
                  : ''
              });
            }}
            placeholder="Loạt phản ứng (Series)..."
            className="bg-slate-50 focus:bg-white border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 focus:outline-none min-h-[42px]"
          />
          <input
            type="text"
            value={activeExperiment.conditionLabel || ''}
            onChange={(e) => handleMetaChange('conditionLabel', e.target.value)}
            placeholder="Biến khảo sát (VD: Dung môi THF)..."
            className="bg-slate-50 focus:bg-white border border-slate-200 rounded-xl px-3 py-2 font-medium text-slate-800 focus:outline-none min-h-[42px]"
          />
          <input
            type="text"
            value={activeExperiment.nextAction || ''}
            onChange={(e) => handleMetaChange('nextAction', e.target.value)}
            placeholder="Việc tiếp theo ở bàn lab..."
            className="bg-teal-50/50 focus:bg-white border border-teal-200 rounded-xl px-3 py-2 font-semibold text-teal-950 focus:outline-none min-h-[42px]"
          />
        </div>
      </div>

      {sampleCreateError && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-semibold no-print shadow-xs"
        >
          <span>{sampleCreateError}</span>
          <div className="flex items-center gap-2">
            {activeExperiment.demoConflict && (
              <button
                type="button"
                onClick={() => openConflictDialog(activeExperiment.id)}
                className="bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
              >
                Đối chiếu xung đột
              </button>
            )}
            <button
              type="button"
              onClick={() => setSampleCreateError('')}
              className="bg-rose-100 hover:bg-rose-200 text-rose-950 text-xs font-bold px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {sampleCreatedToast && (
        <div
          role="status"
          className={`rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-semibold no-print shadow-xs border ${
            sampleCreatedToast.pending
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-emerald-50 border-emerald-300 text-emerald-950'
          }`}
        >
          <div className="flex items-center gap-2">
            <QrCode
              className={`w-4 h-4 flex-shrink-0 ${
                sampleCreatedToast.pending ? 'text-amber-700' : 'text-emerald-700'
              }`}
            />
            <span>
              {sampleCreatedToast.pending
                ? 'Đã lưu mẫu trên máy · Chờ đồng bộ'
                : 'Đã lưu mẫu'}:{' '}
              <strong className="font-mono">{sampleCreatedToast.sampleCode}</strong> ({sampleCreatedToast.label}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (viewMode === 'focus') setActiveNav('column');
              setTimeout(() => {
                document.getElementById('section-samples')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 40);
            }}
            className={`text-white text-xs font-bold px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer ${
              sampleCreatedToast.pending
                ? 'bg-amber-800 hover:bg-amber-900'
                : 'bg-emerald-700 hover:bg-emerald-800'
            }`}
          >
            Xem mẫu & In nhãn QR
          </button>
        </div>
      )}

      {!activeExperiment.inTrash && <div className="no-print flex flex-wrap gap-2 text-sm text-teal-900 [&_button]:bg-teal-50 [&_button]:rounded-xl [&_button]:px-3 [&_button]:min-h-[44px]">
        {!activeExperiment.archived && <button onClick={()=>addExperimentsToToday([id])}>+ Hôm nay</button>}
        <button onClick={()=>openReactionMatrixModal({sourceExperiment:activeExperiment})}>Ma trận từ mẻ này</button>
        <button onClick={()=>openScaleModal(id)}>Đổi quy mô</button>
        <button onClick={async()=>{
          const res = await (activeExperiment.archived ? unarchiveExperiments : archiveExperiments)([id]);
          const problem = res.blocked?.[0] || res.failed?.[0];
          if (problem) alert(problem.reason);
          else if (res.pending?.length) alert('Chờ đồng bộ');
        }}>{activeExperiment.archived?'Khôi phục':'Lưu trữ'}</button>
      </div>}
      <ExperimentReport experiment={activeExperiment} full={printFull} sections={reportSections} preview={reportPreview} onClose={() => setReportPreview(false)} />
      <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => { setPrintFull(false); setReportPreview(true); }}
            className="bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold min-h-[44px] cursor-pointer transition-colors shadow-2xs"
          >
            Xem trước báo cáo
          </button>
          <button
            type="button"
            onClick={() => handlePrint(false)}
            className="bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold min-h-[44px] cursor-pointer transition-colors shadow-2xs"
          >
            In tóm tắt A4
          </button>
          <button
            type="button"
            onClick={() => handlePrint(true)}
            className="bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold min-h-[44px] cursor-pointer transition-colors shadow-2xs"
          >
            In hồ sơ đầy đủ / PDF
          </button>
        </div>

        {viewMode === 'all' && (
          <div className="inline-flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
            <button
              type="button"
              onClick={collapseAll}
              disabled={areAllMainCollapsed}
              aria-label="Thu gọn tất cả các mục"
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed min-h-[38px] cursor-pointer transition-colors"
              title="Thu gọn toàn bộ các mục để xem tổng quan nhanh"
            >
              <ChevronsDownUp className="w-3.5 h-3.5 text-teal-700 flex-shrink-0" />
              <span>Thu gọn tất cả</span>
            </button>
            <button
              type="button"
              onClick={expandAll}
              disabled={areAllMainExpanded}
              aria-expanded={areAllMainExpanded}
              aria-label="Mở rộng tất cả các mục"
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed min-h-[38px] cursor-pointer transition-colors"
              title="Mở rộng toàn bộ các mục chính và mục con"
            >
              <ChevronsUpDown className="w-3.5 h-3.5 text-teal-700 flex-shrink-0" />
              <span>Mở rộng tất cả</span>
            </button>
          </div>
        )}
      </div>
      {reportOptions && <div className="fixed inset-0 z-[110] bg-black/40 flex items-center justify-center p-4 no-print"><section id="report-options-dialog" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Chọn phần báo cáo" className="bg-white rounded-2xl p-6 max-w-xl w-full max-h-[85dvh] overflow-y-auto space-y-3"><h2 className="text-xl font-bold">Chọn phần đưa vào báo cáo</h2><p className="text-sm text-slate-500">Enter: xem trước · Esc: đóng</p><div className="grid sm:grid-cols-2 gap-2">{REPORT_SECTIONS.map(([key, label]) => <label className="flex gap-3 p-2" key={key}><input type="checkbox" checked={reportSections.includes(key)} onChange={(e) => setReportSections((prev) => e.target.checked ? [...prev, key] : prev.filter((item) => item !== key))} />{label}</label>)}</div><button onClick={() => setReportSections(REPORT_SECTIONS.map(([key]) => key))}>Chọn tất cả</button><button className="ml-4" onClick={() => setReportSections([])}>Bỏ chọn tất cả</button><div className="flex gap-3"><button className="border rounded-lg p-3" onClick={() => setReportOptions(false)}>Hủy</button><button disabled={!reportSections.length} className="bg-teal-700 text-white rounded-lg p-3" onClick={() => { setPrintFull(true); setReportOptions(false); setReportPreview(true); }}>Xem trước các phần đã chọn</button></div></section></div>}
      <MedChemTools key={activeExperiment.id} experiment={activeExperiment} onChange={(patch) => updateExperiment(activeExperiment.id, patch)} />
      {(viewMode === 'all' || activeNav === 'apparatus') && (
        <section id="section-apparatus" className="scroll-mt-28">
          <ApparatusPreparation
            experimentId={activeExperiment.id}
            equipment={activeExperiment.equipment || []}
            onChange={handleEquipmentChange}
          />
        </section>
      )}

      {(viewMode === 'all' || activeNav === 'stoichiometry') && (
        <section id="section-stoichiometry" className="scroll-mt-28">
          <StoichiometryTable
            experimentId={activeExperiment.id}
            reagents={activeExperiment.stoichiometry || []}
            onChange={handleStoichiometryChange}
            targetMolecule={activeExperiment.targetMolecule}
            onTargetChange={handleTargetChange}
            units={activeExperiment.units || { mass: 'g', mole: 'mol' }}
            onUnitsChange={handleUnitsChange}
          />
        </section>
      )}

      {(viewMode === 'all' || activeNav === 'timer') && (
        <section id="section-timer" className="scroll-mt-28">
          <ReactionTimer
            experimentId={activeExperiment.id}
            experimentCode={activeExperiment.code}
            experimentTitle={activeExperiment.title}
            timerData={activeExperiment.reactionTimer}
            onChange={handleTimerChange}
            experimentStatus={activeExperiment.status}
            onStatusChange={handleStatusChange}
            checkpoints={activeExperiment.checkpoints || []}
            onAddCheckpoint={(opts) => addExperimentCheckpoint(activeExperiment.id, opts)}
            onCompleteCheckpoint={(chkId) => completeExperimentCheckpoint(activeExperiment.id, chkId)}
            onRemoveCheckpoint={(chkId) => removeExperimentCheckpoint(activeExperiment.id, chkId)}
          />
        </section>
      )}

      {(viewMode === 'all' || activeNav === 'tlc') && (
        <section id="section-tlc" className="scroll-mt-28">
          <TLCTracker
            experimentId={activeExperiment.id}
            experimentCode={activeExperiment.code}
            experimentTitle={activeExperiment.title}
            autoOpenTrigger={tlcAutoOpenToken}
            onAutoOpenHandled={() => setTlcAutoOpenToken(null)}
            tlcList={activeExperiment.tlcTimeline || []}
            onChange={handleTlcChange}
            currentTimerSeconds={totalCurrentTimer}
          />
        </section>
      )}

      {(viewMode === 'all' || activeNav === 'workup') && (
        <section id="section-workup" className="scroll-mt-28">
          <WorkupSection
            experimentId={activeExperiment.id}
            workupData={activeExperiment.workup}
            onChange={handleWorkupChange}
            onQuickCreateSample={activeExperiment.inTrash ? undefined : handleQuickCreateSample}
            massUnit={activeExperiment.units?.mass || 'g'}
            moleUnit={activeExperiment.units?.mole || 'mol'}
            limitingMoles={limitingMoles}
            targetMW={targetMW}
            limitingCoefficient={limitingReagent?.stoichCoefficient ?? 1}
            productCoefficient={activeExperiment.targetMolecule?.stoichCoefficient ?? 1}
          />
        </section>
      )}

      {(viewMode === 'all' || activeNav === 'column') && (
        <section id="section-column" className="scroll-mt-28">
          <ColumnFractionManager onFractionTouched={n=>{setActiveNav("column"); remember({activeNav:"column",lastFractionNumber:n,viewMode});}}
            experimentId={activeExperiment.id}
            experimentCode={activeExperiment.code}
            experimentTitle={activeExperiment.title}
            columnData={activeExperiment.columnAndYield}
            onChange={handleColumnChange}
            onQuickCreateSample={activeExperiment.inTrash ? undefined : handleQuickCreateSample}
            limitingMoles={limitingMoles}
            targetMW={targetMW}
            limitingCoefficient={limitingReagent?.stoichCoefficient ?? 1}
            productCoefficient={activeExperiment.targetMolecule?.stoichCoefficient ?? 1}
            rawTargetMW={activeExperiment.targetMolecule?.molecularWeight ?? ''}
            onTargetMWChange={(val) => handleTargetChange('molecularWeight', val)}
            crudeMass={crudeMassVal}
            massUnit={activeExperiment.units?.mass || 'g'}
            moleUnit={activeExperiment.units?.mole || 'mol'}
          />
          <ProductPuritySection key={`purity-${activeExperiment.id}`} experiment={activeExperiment} onChange={(patch) => updateExperiment(activeExperiment.id, patch)} />
          <div id="section-samples" className="scroll-mt-28 mt-4 sm:mt-6">
            <SampleRegistryPanel mode="experiment" experiment={activeExperiment} />
          </div>
        </section>
      )}

      {/* Step-by-step Prev/Next Footer when in Focus Mode */}
      {viewMode === 'focus' && (
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm flex items-center justify-between gap-3 no-print">
          {prevStage ? (
            <button
              type="button"
              onClick={() => handleStageSelect(prevStage.sectionId, prevStage.id)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold min-h-[44px] cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{prevStage.shortLabel}</span>
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={() => setViewMode('all')}
            className="text-xs font-semibold text-teal-700 hover:underline px-2 py-1 cursor-pointer"
          >
            Hiện toàn bộ quy trình
          </button>

          {nextStage ? (
            <button
              type="button"
              onClick={() => handleStageSelect(nextStage.sectionId, nextStage.id)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-bold min-h-[44px] cursor-pointer shadow-sm transition-colors"
            >
              <span>Tiếp: {nextStage.shortLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleManualSave}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold min-h-[44px] cursor-pointer shadow-sm transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>Lưu Sổ Tay</span>
            </button>
          )}
        </div>
      )}
    </div>
  );

  // ============================================================================
  // LAYOUT 1: MAC / LAPTOP WIDESCREEN WORKSTATION (Full-Width 1440px Canvas)
  // ============================================================================
  if (isMac) {
    return (
      <div className="max-w-[1440px] mx-auto px-6 py-5 space-y-5 pb-20">
        {/* Top Action, Live Timer & View Mode Bar */}
        <div className="flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-2.5">
            <button
              onClick={onBackToDashboard}
              className="flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-teal-700 bg-white hover:bg-slate-50 px-3.5 py-2 rounded-xl border border-slate-200 shadow-xs transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Danh sách phản ứng</span>
            </button>

            {/* Segmented Mode Switcher: Toàn trang vs Từng mục */}
            <div className="bg-white p-1 rounded-xl border border-slate-200 shadow-xs inline-flex items-center">
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  viewMode === 'all'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>Toàn trang</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focus')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  viewMode === 'focus'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Từng mục</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Live Reaction Timer Pill */}
            <button
              type="button"
              onClick={() => handleStageSelect('section-timer', 'timer')}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                activeExperiment.reactionTimer?.status === 'running'
                  ? 'bg-slate-900 text-white border-emerald-500/60 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-teal-300 shadow-xs'
              }`}
              title="Chuyển đến đồng hồ phản ứng"
            >
              <Timer
                className={`w-4 h-4 ${
                  activeExperiment.reactionTimer?.status === 'running'
                    ? 'text-emerald-400 animate-spin'
                    : 'text-teal-600'
                }`}
              />
              <span className="text-slate-400 font-medium">Thời gian khuấy:</span>
              <span className="font-mono tabular-nums font-extrabold text-sm">
                {formatTime(totalCurrentTimer)}
              </span>
              {activeExperiment.reactionTimer?.status === 'running' && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              )}
            </button>

            <button
              type="button"
              onClick={() => duplicateExperiment(activeExperiment.id)}
              className="bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl border border-slate-200 flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Copy className="w-3.5 h-3.5 text-slate-500" />
              <span>Nhân bản</span>
            </button>

            <button
              onClick={handleManualSave}
              disabled={isSyncing}
              className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saveToast ? 'Đã lưu!' : isSyncing ? 'Đang lưu...' : 'Lưu sổ tay'}</span>
            </button>

            <button
              onClick={() => handlePrint(false)}
              className="bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl border border-slate-200 flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="In sổ tay"
            >
              <Printer className="w-4 h-4 text-slate-500" />
              <span>In sổ tay</span>
            </button>
          </div>
        </div>

        {/* Full-Width Widescreen Experiment Dossier Card */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm card-print">
          <div className="grid grid-cols-12 gap-5 items-center">
            {/* Left 8 cols: Code, Date, Status + Title */}
            <div className="col-span-8 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={activeExperiment.code || ''}
                  onChange={(e) => handleMetaChange('code', e.target.value)}
                  placeholder="Mã TN"
                  className="w-32 font-mono tabular-nums font-bold text-xs bg-teal-50 border border-teal-200 text-teal-800 px-3 py-1.5 rounded-xl focus:outline-none uppercase"
                />

                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  <input
                    type="date"
                    value={activeExperiment.date || ''}
                    onChange={(e) => handleMetaChange('date', e.target.value)}
                    className="bg-transparent text-xs font-mono tabular-nums text-slate-700 focus:outline-none"
                  />
                </div>

                <select
                  value={activeExperiment.status || 'draft'}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  className="text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none"
                >
                  <option value="draft">Bản nháp</option>
                  <option value="running">Đang khuấy</option>
                  <option value="paused">Tạm dừng</option>
                  <option value="workup">Xử lý thô</option>
                  <option value="purification">Sắc ký cột</option>
                  <option value="completed">Hoàn thành</option>
                </select>
              </div>

              <input
                type="text"
                value={activeExperiment.title || ''}
                onChange={(e) => handleMetaChange('title', e.target.value)}
                placeholder="Tên phản ứng thí nghiệm..."
                className="w-full text-2xl font-extrabold text-slate-900 border-0 border-b-2 border-transparent focus:border-teal-600 py-0.5 focus:outline-none transition-colors"
              />
            </div>

            {/* Right 4 cols: Researcher & Lab Room */}
            <div className="col-span-4 grid grid-cols-1 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div className="flex items-center gap-2">
                <User className="w-3.5 h-3.5 text-teal-600 flex-shrink-0" />
                <input
                  type="text"
                  value={activeExperiment.researcher || ''}
                  onChange={(e) => handleMetaChange('researcher', e.target.value)}
                  placeholder="Nghiên cứu viên..."
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <Building className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                <input
                  type="text"
                  value={activeExperiment.labRoom || ''}
                  onChange={(e) => handleMetaChange('labRoom', e.target.value)}
                  placeholder="Phòng thí nghiệm..."
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Sticky 6-Stage Horizontal Workstation Bar */}
        <div className="sticky top-16 z-30 bg-slate-900/95 backdrop-blur-md p-1.5 rounded-2xl shadow-md border border-slate-800 grid grid-cols-6 gap-1.5 no-print">
          {WORKFLOW_STAGES.map((stage) => {
            const Icon = stage.icon;
            const isActive = activeNav === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => handleStageSelect(stage.sectionId, stage.id)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? stage.activeBg + ' shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-white' : stage.accent}`} />
                  <span className="truncate">{stage.fullLabel}</span>
                </span>
                <span
                  className={`font-mono tabular-nums text-[10px] px-2 py-0.5 rounded-md ml-1.5 flex-shrink-0 ${
                    isActive
                      ? 'bg-black/20 text-white'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {getStageBadgeText(stage.id)}
                </span>
              </button>
            );
          })}
        </div>

        {/* FULL-WIDTH MAIN WORKSTATION CANVAS (100% of 1440px width) */}
        <div className="min-w-0">
          {renderModules()}
        </div>
      </div>
    );
  }

  // ============================================================================
  // LAYOUT 2: IPAD LAB WORKBENCH (Dedicated Tablet Hybrid Interface)
  // ============================================================================
  if (isIPad) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-5 py-4 space-y-4 pb-20">
        {/* Top Action & View Mode Bar */}
        <div className="flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2">
            <button
              onClick={onBackToDashboard}
              className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-700 hover:text-teal-700 bg-white hover:bg-slate-50 px-3.5 py-2 rounded-2xl border border-slate-200 shadow-xs min-h-[42px] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Danh Sách</span>
            </button>

            {/* Segmented Mode Switcher: Toàn trang vs Từng bước */}
            <div className="bg-white p-1 rounded-2xl border border-slate-200 shadow-xs inline-flex items-center">
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  viewMode === 'all'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>Toàn trang</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focus')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  viewMode === 'focus'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Từng mục</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {saveToast && (
              <span className="text-xs bg-emerald-100 text-emerald-800 font-bold px-3 py-2 rounded-xl border border-emerald-300 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Đã lưu!
              </span>
            )}

            <button
              onClick={handleManualSave}
              disabled={isSyncing}
              className="bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-bold px-4 py-2 rounded-2xl flex items-center gap-1.5 shadow-md min-h-[42px] cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{isSyncing ? 'Đang lưu...' : 'Lưu Sổ Tay'}</span>
            </button>

            <button
              onClick={() => handlePrint(false)}
              className="bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold px-3.5 py-2 rounded-2xl border border-slate-200 flex items-center gap-1.5 shadow-xs min-h-[42px] cursor-pointer"
            >
              <Printer className="w-4 h-4 text-slate-500" />
              <span>In sổ tay</span>
            </button>
          </div>
        </div>

        {/* iPad 2-Zone Experiment Dossier Card */}
        <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm card-print">
          <div className="grid grid-cols-12 gap-4 items-center">
            {/* Left 7 cols: Code, Date, Status + Title */}
            <div className="col-span-7 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={activeExperiment.code || ''}
                  onChange={(e) => handleMetaChange('code', e.target.value)}
                  placeholder="Mã TN"
                  className="w-28 font-mono tabular-nums font-bold text-xs sm:text-sm bg-teal-50 border border-teal-200 text-teal-800 px-3 py-2 rounded-xl focus:outline-none uppercase min-h-[42px]"
                />

                <div className="flex items-center gap-1.5 text-xs text-slate-500 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl min-h-[42px]">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                  <input
                    type="date"
                    value={activeExperiment.date || ''}
                    onChange={(e) => handleMetaChange('date', e.target.value)}
                    className="bg-transparent text-xs font-mono tabular-nums text-slate-700 focus:outline-none"
                  />
                </div>

                <select
                  value={activeExperiment.status || 'draft'}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none min-h-[42px]"
                >
                  <option value="draft">Bản nháp</option>
                  <option value="running">Đang khuấy</option>
                  <option value="paused">Tạm dừng</option>
                  <option value="workup">Xử lý thô</option>
                  <option value="purification">Sắc ký cột</option>
                  <option value="completed">Hoàn thành</option>
                </select>
              </div>

              <input
                type="text"
                value={activeExperiment.title || ''}
                onChange={(e) => handleMetaChange('title', e.target.value)}
                placeholder="Tên phản ứng thí nghiệm..."
                className="w-full text-lg sm:text-xl font-extrabold text-slate-900 border-0 border-b-2 border-transparent focus:border-teal-600 py-0.5 focus:outline-none transition-colors"
              />
            </div>

            {/* Right 5 cols: Researcher & Lab Room */}
            <div className="col-span-5 grid grid-cols-1 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-teal-600 flex-shrink-0" />
                <input
                  type="text"
                  value={activeExperiment.researcher || ''}
                  onChange={(e) => handleMetaChange('researcher', e.target.value)}
                  placeholder="Nghiên cứu viên..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none min-h-[38px]"
                />
              </div>

              <div className="flex items-center gap-2">
                <Building className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <input
                  type="text"
                  value={activeExperiment.labRoom || ''}
                  onChange={(e) => handleMetaChange('labRoom', e.target.value)}
                  placeholder="Phòng thí nghiệm..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none min-h-[38px]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* iPad Sticky 6-Stage Workbench Dock */}
        <div className="sticky top-16 z-30 bg-slate-900/95 backdrop-blur-md p-1.5 rounded-2xl shadow-lg border border-slate-800 grid grid-cols-6 gap-1.5 no-print">
          {WORKFLOW_STAGES.map((stage) => {
            const Icon = stage.icon;
            const isActive = activeNav === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => handleStageSelect(stage.sectionId, stage.id)}
                className={`flex flex-col items-center justify-center py-2 px-1.5 rounded-xl transition-all cursor-pointer min-h-[54px] ${
                  isActive
                    ? stage.activeBg + ' shadow-md'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-white' : stage.accent}`} />
                  <span className="text-xs font-bold whitespace-nowrap">{stage.shortLabel}</span>
                </div>
                <span
                  className={`text-[10px] font-mono tabular-nums mt-0.5 px-1.5 py-0.2 rounded ${
                    isActive ? 'text-white/90 font-semibold' : 'text-slate-400'
                  }`}
                >
                  {getStageBadgeText(stage.id)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Render Synthesis Modules */}
        {renderModules()}
      </div>
    );
  }

  // ============================================================================
  // LAYOUT 3: IPHONE ONE-HANDED MOBILE LAB BENCH
  // ============================================================================
  return (
    <div className="max-w-xl mx-auto px-3 py-3 space-y-3.5 pb-28">
      {/* Top Navigation & Action Bar */}
      <div className="flex items-center justify-between gap-1.5 no-print">
        <button
          onClick={onBackToDashboard}
          className="flex items-center gap-1 text-xs font-semibold text-slate-700 bg-white px-3 py-2 rounded-2xl border border-slate-200 shadow-xs min-h-[40px] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5 flex-shrink-0" />
          <span>Danh Sách</span>
        </button>

        {/* Quick Focus vs Full Scroll Switcher on iPhone */}
        <div className="bg-white p-0.5 rounded-xl border border-slate-200 inline-flex items-center">
          <button
            type="button"
            onClick={() => setViewMode('all')}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
              viewMode === 'all' ? 'bg-teal-600 text-white' : 'text-slate-600'
            }`}
          >
            Toàn bộ
          </button>
          <button
            type="button"
            onClick={() => setViewMode('focus')}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
              viewMode === 'focus' ? 'bg-teal-600 text-white' : 'text-slate-600'
            }`}
          >
            Từng mục
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleManualSave}
            disabled={isSyncing}
            className="bg-teal-600 active:bg-teal-800 text-white text-xs font-bold px-3 py-2 rounded-2xl flex items-center gap-1 shadow-sm min-h-[40px] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 flex-shrink-0" />
            <span>{saveToast ? 'Đã lưu!' : 'Lưu'}</span>
          </button>

          <button
            onClick={() => handlePrint(false)}
            className="bg-white text-slate-700 p-2 rounded-2xl border border-slate-200 shadow-xs min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
            title="In sổ tay"
          >
            <Printer className="w-4 h-4 text-slate-500" />
          </button>
        </div>
      </div>

      {/* Compact Single-Card Metadata Header on iPhone */}
      <div className="bg-white rounded-3xl p-3.5 border border-slate-200 shadow-xs space-y-2.5 card-print">
        <div className="grid grid-cols-12 items-center gap-1.5">
          <input
            type="text"
            value={activeExperiment.code || ''}
            onChange={(e) => handleMetaChange('code', e.target.value)}
            placeholder="Mã TN"
            className="col-span-3 font-mono tabular-nums font-bold text-xs bg-teal-50 border border-teal-200 text-teal-800 px-2 py-2 rounded-xl focus:outline-none min-h-[40px] uppercase"
          />

          <div className="col-span-5 flex items-center gap-1 text-xs text-slate-500 bg-slate-50 border border-slate-200 px-2 py-2 rounded-xl min-h-[40px] min-w-0">
            <input
              type="date"
              value={activeExperiment.date || ''}
              onChange={(e) => handleMetaChange('date', e.target.value)}
              className="bg-transparent text-xs font-mono tabular-nums text-slate-700 focus:outline-none w-full min-w-0"
            />
          </div>

          <select
            value={activeExperiment.status || 'draft'}
            onChange={(e) => handleStatusChange(e.target.value)}
            className="col-span-4 text-xs font-bold px-2 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none min-h-[40px] truncate"
          >
            <option value="draft">Bản nháp</option>
            <option value="running">Đang khuấy</option>
            <option value="paused">Tạm dừng</option>
            <option value="workup">Xử lý thô</option>
            <option value="purification">Sắc ký cột</option>
            <option value="completed">Hoàn thành</option>
          </select>
        </div>

        <input
          type="text"
          value={activeExperiment.title || ''}
          onChange={(e) => handleMetaChange('title', e.target.value)}
          placeholder="Tên phản ứng thí nghiệm..."
          className="w-full text-base font-extrabold text-slate-900 border-0 border-b border-slate-200 focus:border-teal-600 py-1 focus:outline-none"
        />

        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 min-w-0">
            <User className="w-3.5 h-3.5 text-teal-600 flex-shrink-0" />
            <input
              type="text"
              value={activeExperiment.researcher || ''}
              onChange={(e) => handleMetaChange('researcher', e.target.value)}
              placeholder="Người thực hiện..."
              className="w-full min-w-0 bg-transparent text-xs font-semibold text-slate-800 focus:outline-none truncate"
            />
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 min-w-0">
            <Building className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
            <input
              type="text"
              value={activeExperiment.labRoom || ''}
              onChange={(e) => handleMetaChange('labRoom', e.target.value)}
              placeholder="Phòng lab..."
              className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-700 focus:outline-none truncate"
            />
          </div>
        </div>
      </div>

      {/* Render Synthesis Modules */}
      {renderModules()}

      {/* FLOATING MINI LIVE TIMER BAR ON IPHONE */}
      {activeExperiment.reactionTimer?.status === 'running' && (
        <div className="fixed bottom-16 left-3 right-3 z-40 mb-safe animate-in slide-in-from-bottom-4 no-print">
          <div
            onClick={() => handleStageSelect('section-timer', 'timer')}
            className="bg-slate-900/95 text-white p-2.5 rounded-2xl shadow-2xl border border-emerald-500/50 backdrop-blur-md flex items-center justify-between cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping"></span>
              <div>
                <div className="text-[10px] text-emerald-300 uppercase tracking-wider font-bold leading-none">
                  Phản ứng đang khuấy
                </div>
                <div className="font-mono tabular-nums text-sm font-extrabold text-white mt-0.5">
                  {formatTime(totalCurrentTimer)}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStageSelect('section-timer', 'timer');
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer"
            >
              Xem đồng hồ
            </button>
          </div>
        </div>
      )}

      {/* IPHONE BOTTOM NAVIGATION BAR (Thumb Zone Optimized & Compact) */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 no-print pb-safe">
        <div className="grid grid-cols-6 h-14 items-center px-1">
          {WORKFLOW_STAGES.map((stage) => {
            const Icon = stage.icon;
            const isActive = activeNav === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => handleStageSelect(stage.sectionId, stage.id)}
                className={`relative flex flex-col items-center justify-center h-full transition-colors cursor-pointer ${
                  isActive ? `${stage.accent} font-bold` : 'text-slate-400'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 w-6 h-0.5 rounded-full bg-teal-400" />
                )}
                <Icon className="w-4 h-4 mb-0.5" />
                <span className="text-[10px] leading-tight whitespace-nowrap">
                  {stage.shortLabel}
                </span>
                {stage.id === 'timer' &&
                  activeExperiment.reactionTimer?.status === 'running' && (
                    <span className="absolute top-1.5 right-2.5 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
