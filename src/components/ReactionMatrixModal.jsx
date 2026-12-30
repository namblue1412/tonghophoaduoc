import React, { useState, useEffect, useMemo } from 'react';
import {
  Grid,
  X,
  Plus,
  Trash2,
  Copy,
  ArrowRight,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Beaker
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { DecimalInput } from './DecimalInput.jsx';
import { formatDecimal } from '../domain/display.js';
import {
  MAX_MATRIX_RUNS,
  addOrDuplicateMatrixColumn,
  applyMatrixValueToColumns,
  copyMatrixCellToRight,
  createReactionMatrixState,
  detectMatrixOverwriteConflicts,
  evaluateReactionMatrix,
  generateMatrixRunCodes,
  removeMatrixColumn,
  setMatrixColumnCell,
  splitStartingRunCode
} from '../domain/reactionMatrix.js';
import { searchChemicalLibrary } from '../domain/chemicalLibrary.js';

export function ReactionMatrixModal({ onRunsCreated, onOpenCompareForIds }) {
  const {
    experiments,
    chemicalLibrary,
    matrixModalConfig,
    closeReactionMatrixModal,
    createRunsFromMatrix
  } = useExperiment();

  const isOpen = Boolean(matrixModalConfig);

  const [matrix, setMatrix] = useState(null);
  const [undoStack, setUndoStack] = useState([]);
  const [selectedColIds, setSelectedColIds] = useState([]);
  const [bulkRowKey, setBulkRowKey] = useState('temperature');
  const [bulkValue, setBulkValue] = useState('');
  const [addToTodayAfter, setAddToTodayAfter] = useState(true);
  const [openCompareAfter, setOpenCompareAfter] = useState(false);
  const [confirmLabelPurity, setConfirmLabelPurity] = useState(false);
  const [alreadySavedIds, setAlreadySavedIds] = useState(() => new Set());
  const [savedRunSnapshots, setSavedRunSnapshots] = useState([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [activeChemSuggestRowId, setActiveChemSuggestRowId] = useState(null);

  useEffect(() => {
    if (!matrixModalConfig) return;
    const src = matrixModalConfig.sourceExperiment || null;
    const initial = createReactionMatrixState({
      sourceExperiment: src,
      runCount: matrixModalConfig.runCount || 4,
      startingCode: matrixModalConfig.startingCode || (src?.code ? `${src.code}-01` : 'D1-01'),
      seriesId: matrixModalConfig.seriesId || src?.seriesId || '',
      seriesName: matrixModalConfig.seriesName || src?.seriesName || ''
    });
    setMatrix(initial);
    setUndoStack([]);
    setSelectedColIds([]);
    setBulkValue('');
    setConfirmLabelPurity(false);
    setAlreadySavedIds(new Set());
    setSavedRunSnapshots([]);
    setFeedback(null);
  }, [matrixModalConfig]);

  useDialogKeys({
    active: isOpen,
    onClose: closeReactionMatrixModal,
    busy
  });

  const pushMatrixChange = (nextMatrix) => {
    setUndoStack((prev) => [matrix, ...prev].slice(0, 20));
    setMatrix(nextMatrix);
  };

  const handleUndoMatrixEdit = () => {
    if (undoStack.length === 0) return;
    const [prev, ...rest] = undoStack;
    setMatrix(prev);
    setUndoStack(rest);
  };

  const evaluation = useMemo(() => {
    if (!matrix) return null;
    return evaluateReactionMatrix(matrix, {
      existingExperiments: experiments,
      applyConfirmedLabelPurity: confirmLabelPurity
    });
  }, [matrix, experiments, confirmLabelPurity]);

  if (!isOpen || !matrix || !evaluation) return null;

  const handleRegenerateCodes = (nextStartCode, nextCount = matrix.columns.length) => {
    const { prefix, startToken, numberingMode } = splitStartingRunCode(nextStartCode);
    const codes = generateMatrixRunCodes({
      prefix,
      startCodeOrNumber: startToken,
      count: nextCount,
      numberingMode
    });
    let nextCols = [...matrix.columns];
    while (nextCols.length < codes.length) {
      nextCols.push({
        ...structuredClone(nextCols[nextCols.length - 1] || {}),
        colId: `mcol-${crypto.randomUUID()}`,
        manualCells: {}
      });
    }
    if (nextCols.length > codes.length) {
      nextCols = nextCols.slice(0, codes.length);
    }
    nextCols = nextCols.map((col, idx) => ({
      ...col,
      code: codes[idx]
    }));
    pushMatrixChange({
      ...matrix,
      startingCode: nextStartCode,
      numberingMode,
      columns: nextCols
    });
  };

  const updateSharedReagent = (rowId, patch) => {
    const nextRows = matrix.sharedReagents.map((r) => {
      if (r.id !== rowId) {
        return patch.isLimiting ? { ...r, isLimiting: false } : r;
      }
      return { ...r, ...patch };
    });
    pushMatrixChange({ ...matrix, sharedReagents: nextRows });
  };

  const applyLibraryChemToSharedRow = (rowId, chemEntry) => {
    updateSharedReagent(rowId, {
      name: chemEntry.name,
      formula: chemEntry.formula || '',
      mw: chemEntry.mw || '',
      cas: chemEntry.cas || '',
      smiles: chemEntry.smiles || '',
      labelPurity: chemEntry.lots?.[0]?.labelPurity || '100',
      sourceSampleRef: chemEntry.synthesizedFrom ? structuredClone(chemEntry.synthesizedFrom) : null
    });
    setActiveChemSuggestRowId(null);
  };

  const handleAddSharedRow = (type = 'reagent') => {
    pushMatrixChange({
      ...matrix,
      sharedReagents: [
        ...matrix.sharedReagents,
        {
          id: `mrow-${crypto.randomUUID()}`,
          type,
          name: '',
          formula: '',
          mw: '',
          cas: '',
          smiles: '',
          purity: '100',
          labelPurity: '',
          isLimiting: false,
          stoichCoefficient: '',
          plannedMass: '',
          plannedRatio: '',
          plannedVolume: ''
        }
      ]
    });
  };

  const handleApplyBulkRowValue = () => {
    const targets = selectedColIds.length > 0 ? selectedColIds : matrix.columns.map((c) => c.colId);
    const conflicts = detectMatrixOverwriteConflicts(matrix, bulkRowKey, targets, bulkValue);
    if (conflicts.length > 0) {
      const ok = window.confirm(
        `Có ${conflicts.length} mẻ (${conflicts.map((c) => c.code).join(', ')}) đã được bạn chỉnh tay riêng ở thông số này.\nBạn có muốn ghi đè tất cả bằng "${bulkValue}" không?`
      );
      if (!ok) return;
    }
    // Check library match if bulkRowKey is chem:<rowId>
    let payload = bulkValue;
    if (bulkRowKey.startsWith('chem:')) {
      const libSearch = searchChemicalLibrary(chemicalLibrary, bulkValue);
      if (libSearch.exactMatches.length === 1) {
        payload = libSearch.exactMatches[0];
      }
    }
    pushMatrixChange(applyMatrixValueToColumns(matrix, bulkRowKey, targets, payload));
  };

  const handleCreateBatch = async () => {
    const remaining = evaluation.experiments.filter(e=>!alreadySavedIds.has(e.id));
    const codes = remaining.map(e=>e.code.trim().toUpperCase());
    if (matrix.columns.some(c=>!c.code.trim()) || codes.some(c=>!c) || new Set(codes).size!==codes.length ||
        experiments.some(e=>codes.includes(e.code?.trim().toUpperCase()))) {
      setFeedback({error:true,message:'Mã mẻ bị trùng hoặc để trống. Hãy sửa trước khi lưu.'});
      return;
    }
    if (!matrix.title.trim()) {
      setFeedback({ error: true, message: 'Vui lòng nhập tên phản ứng / loạt khảo sát.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await createRunsFromMatrix(evaluation.experiments, {
        alreadySavedIds,
        addToToday: addToTodayAfter
      });
      const combinedSaved = [...savedRunSnapshots, ...res.savedRuns];
      const nextSavedIds = new Set([...alreadySavedIds, ...res.savedRuns.map((r) => r.id)]);
      setSavedRunSnapshots(combinedSaved);
      setAlreadySavedIds(nextSavedIds);

      if (res.failedRuns.length > 0) {
        setFeedback({
          error: true,
          message: `Đã lưu ${combinedSaved.length}/${evaluation.experiments.length} mẻ. Còn ${res.failedRuns.length} mẻ lỗi (${res.failedRuns.map((f) => f.experiment.code).join(', ')}) — bản nháp ma trận được giữ nguyên, bấm "Thử lại các mẻ chưa lưu" để lưu phần còn thiếu mà không tạo trùng.`
        });
        return;
      }

      closeReactionMatrixModal();
      if (openCompareAfter && onOpenCompareForIds) {
        onOpenCompareForIds(combinedSaved.map((r) => r.id));
      } else {
        onRunsCreated?.(combinedSaved);
      }
    } catch (err) {
      setFeedback({ error: true, message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const bulkOptions = [
    { key: 'temperature', label: 'Nhiệt độ (°C)' },
    { key: 'plannedHours', label: 'Thời gian dự kiến (giờ)' },
    { key: 'stirringSpeed', label: 'Tốc độ khuấy (rpm)' },
    { key: 'concentrationM', label: 'Nồng độ (M)' },
    { key: 'scaleMass', label: `Quy mô chất giới hạn (${matrix.units.mass})` },
    { key: 'workupNote', label: 'Quy trình chiết / xử lý thô' },
    { key: 'planNotes', label: 'Ghi chú kế hoạch' },
    ...matrix.sharedReagents
      .filter((r) => !r.isLimiting && r.type !== 'solvent' && r.type !== 'base_acid')
      .map((r) => ({ key: `eq:${r.id}`, label: `Eq của ${r.name || 'Tác chất'}` })),
    ...matrix.sharedReagents.map((r) => ({
      key: `chem:${r.id}`,
      label: `Đổi chất cho dòng ${r.name || r.type}`
    }))
  ];

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-xs" onClick={closeReactionMatrixModal} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Ma trận khảo sát nhiều điều kiện phản ứng"
        className="relative z-10 bg-white rounded-3xl max-w-[1400px] w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-4 py-3.5 sm:px-6 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-teal-600 rounded-xl">
              <Grid className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold">
                Ma Trận Khảo Sát Nhiều Điều Kiện Phản Ứng ( tối đa {MAX_MATRIX_RUNS} mẻ/lần )
              </h2>
              <p className="text-xs text-slate-300">
                Nhập hóa chất 1 lần · Khảo sát đồng thời dung môi, xúc tác, Eq, nhiệt độ, nồng độ, quy mô · Tách biệt tuyệt đối số dự kiến & số cân thực
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {undoStack.length > 0 && (
              <button
                type="button"
                onClick={handleUndoMatrixEdit}
                className="bg-slate-800 hover:bg-slate-700 text-teal-200 border border-slate-700 text-xs font-bold px-3 py-2 rounded-xl inline-flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Hoàn tác ({undoStack.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={closeReactionMatrixModal}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Section 1: Common Series Info & Code Generator */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs">
            <label className="lg:col-span-2 font-bold text-slate-700">
              Tên phản ứng / Loạt khảo sát (*)
              <input
                type="text"
                value={matrix.title}
                onChange={(e) => setMatrix({ ...matrix, title: e.target.value })}
                placeholder="VD: Khảo sát điều kiện Amid hóa D1"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Dự án
              <input
                type="text"
                value={matrix.projectName}
                onChange={(e) => setMatrix({ ...matrix, projectName: e.target.value })}
                placeholder="VD: Đề tài D1"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Mã bắt đầu (giữ số 0 đầu)
              <input
                type="text"
                value={matrix.startingCode}
                onChange={(e) => handleRegenerateCodes(e.target.value, matrix.columns.length)}
                placeholder="D1-01 hoặc D1-A"
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold text-teal-900 min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Số mẻ (1 – {MAX_MATRIX_RUNS})
              <input
                type="number"
                min={1}
                max={MAX_MATRIX_RUNS}
                value={matrix.columns.length}
                onChange={(e) =>
                  handleRegenerateCodes(
                    matrix.startingCode,
                    Math.max(1, Math.min(MAX_MATRIX_RUNS, Number(e.target.value) || 1))
                  )
                }
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[42px]"
              />
            </label>
            <label className="font-bold text-slate-700">
              Hệ đơn vị kế hoạch
              <select
                value={matrix.units.mass}
                onChange={(e) => {
                  const m = e.target.value;
                  pushMatrixChange({
                    ...matrix,
                    units: { mass: m, mole: m === 'mg' ? 'mmol' : 'mol' }
                  });
                }}
                className="w-full mt-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold min-h-[42px]"
              >
                <option value="mg">mg / mmol</option>
                <option value="g">g / mol</option>
              </select>
            </label>
          </div>

          {/* Section 2: Shared Chemicals & Target Molecule (Entered ONCE!) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Beaker className="w-4 h-4 text-teal-700" />
                  <span>1. Khai báo hóa chất dùng chung (nhập 1 lần duy nhất)</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Độ sạch mặc định 100%; ô thực cân (m thực, V thực, d, ghi chú) của tất cả mẻ tạo ra luôn để trống.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => handleAddSharedRow('reagent')} className="text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-950 border border-teal-200 px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer">
                  + Tác chất
                </button>
                <button type="button" onClick={() => handleAddSharedRow('catalyst')} className="text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer">
                  + Xúc tác
                </button>
                <button type="button" onClick={() => handleAddSharedRow('solvent')} className="text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer">
                  + Dung môi
                </button>
              </div>
            </div>

            {/* Target Molecule Row */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 bg-teal-50/50 border border-teal-200 rounded-xl p-3 text-xs">
              <input
                type="text"
                value={matrix.targetMolecule.name}
                onChange={(e) => setMatrix({ ...matrix, targetMolecule: { ...matrix.targetMolecule, name: e.target.value } })}
                placeholder="Tên sản phẩm mục tiêu..."
                className="bg-white border border-teal-300 rounded-lg px-2.5 py-1.5 font-bold min-h-[38px]"
              />
              <input
                type="text"
                value={matrix.targetMolecule.molecularFormula}
                onChange={(e) => setMatrix({ ...matrix, targetMolecule: { ...matrix.targetMolecule, molecularFormula: e.target.value } })}
                placeholder="CTPT sản phẩm..."
                className="bg-white border border-teal-300 rounded-lg px-2.5 py-1.5 font-mono min-h-[38px]"
              />
              <DecimalInput
                value={matrix.targetMolecule.molecularWeight}
                onChange={(e) => setMatrix({ ...matrix, targetMolecule: { ...matrix.targetMolecule, molecularWeight: e.target.value } })}
                placeholder="MW sản phẩm (g/mol)"
                className="bg-white border border-teal-300 rounded-lg px-2.5 py-1.5 font-mono font-bold min-h-[38px]"
              />
              <DecimalInput
                value={matrix.targetMolecule.stoichCoefficient}
                onChange={(e) => setMatrix({ ...matrix, targetMolecule: { ...matrix.targetMolecule, stoichCoefficient: e.target.value } })}
                placeholder="Hệ số ν SP (mặc định 1)"
                className="bg-white border border-teal-300 rounded-lg px-2.5 py-1.5 font-mono min-h-[38px]"
              />
            </div>

            {/* Shared Reagents List */}
            <div className="space-y-2">
              {matrix.sharedReagents.map((row) => {
                const suggestions =
                  activeChemSuggestRowId === row.id && row.name.trim()
                    ? searchChemicalLibrary(chemicalLibrary, row.name).matches.slice(0, 5)
                    : [];
                const isSolvent = row.type === 'solvent' || row.type === 'base_acid';

                return (
                  <div key={row.id} className="relative grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs">
                    <select
                      value={row.type}
                      onChange={(e) => updateSharedReagent(row.id, { type: e.target.value, isLimiting: e.target.value === 'solvent' ? false : row.isLimiting })}
                      className="sm:col-span-2 bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold min-h-[38px]"
                    >
                      <option value="starting_material">Chất đầu (SM)</option>
                      <option value="reagent">Tác chất</option>
                      <option value="catalyst">Xúc tác</option>
                      <option value="solvent">Dung môi</option>
                    </select>

                    <div className="sm:col-span-3 relative">
                      <input
                        type="text"
                        value={row.name}
                        onFocus={() => setActiveChemSuggestRowId(row.id)}
                        onChange={(e) => {
                          setActiveChemSuggestRowId(row.id);
                          updateSharedReagent(row.id, {name:e.target.value, ...(row.name ? {
                            mw:'',formula:'',cas:'',smiles:'',labelPurity:'',sourceSampleRef:null
                          } : {})});
                        }}
                        placeholder={isSolvent ? 'Tên dung môi chung (VD: DMF)...' : 'Tên hóa chất (gõ để gợi ý)...'}
                        className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-bold min-h-[38px]"
                      />
                      {suggestions.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-slate-300 rounded-xl shadow-lg p-1 space-y-1">
                          {suggestions.map((sug) => (
                            <button
                              key={sug.id}
                              type="button"
                              onClick={() => applyLibraryChemToSharedRow(row.id, sug)}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-xs flex items-center justify-between"
                            >
                              <span className="font-bold text-slate-900">
                                {sug.name} {sug.saltHydrateForm ? `(${sug.saltHydrateForm})` : ''}
                              </span>
                              <span className="font-mono text-teal-800">MW {sug.mw || '—'}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <DecimalInput
                      value={row.mw}
                      disabled={isSolvent}
                      onChange={(e) => updateSharedReagent(row.id, { mw: e.target.value })}
                      placeholder={isSolvent ? 'MW (tùy chọn)' : 'MW (g/mol)'}
                      className="sm:col-span-2 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold min-h-[38px]"
                    />

                    {isSolvent ? (
                      <DecimalInput
                        value={row.plannedVolume}
                        onChange={(e) => updateSharedReagent(row.id, { plannedVolume: e.target.value })}
                        placeholder="V dự kiến (mL)"
                        className="sm:col-span-3 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono min-h-[38px]"
                      />
                    ) : row.isLimiting ? (
                      <DecimalInput
                        value={row.plannedMass}
                        onChange={(e) => updateSharedReagent(row.id, { plannedMass: e.target.value })}
                        placeholder={`m dự kiến (${matrix.units.mass})`}
                        className="sm:col-span-3 bg-teal-50 border border-teal-300 text-teal-950 rounded-lg px-2.5 py-1.5 font-mono font-bold min-h-[38px]"
                      />
                    ) : (
                      <DecimalInput
                        value={row.plannedRatio}
                        onChange={(e) => updateSharedReagent(row.id, { plannedRatio: e.target.value })}
                        placeholder="Eq mặc định (VD: 1,5)"
                        className="sm:col-span-3 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono font-bold min-h-[38px]"
                      />
                    )}

                    <div className="sm:col-span-2 flex items-center justify-end gap-2">
                      {!isSolvent && row.type !== 'catalyst' && (
                        <label className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-900 cursor-pointer">
                          <input
                            type="radio"
                            checked={Boolean(row.isLimiting)}
                            onChange={() => updateSharedReagent(row.id, { isLimiting: true, plannedRatio: '1' })}
                            className="accent-teal-600"
                          />
                          <span>Giới hạn</span>
                        </label>
                      )}
                      {matrix.sharedReagents.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            pushMatrixChange({
                              ...matrix,
                              sharedReagents: matrix.sharedReagents.filter((r) => r.id !== row.id)
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Xóa dòng hóa chất này"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Batch Fill Bar & Multi-Condition Matrix Table */}
          <div className="space-y-3">
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs text-indigo-950">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-extrabold">Điền nhanh theo hàng:</span>
                <select
                  value={bulkRowKey}
                  onChange={(e) => setBulkRowKey(e.target.value)}
                  className="bg-white border border-indigo-300 rounded-xl px-2.5 py-1.5 font-bold min-h-[38px]"
                >
                  {bulkOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={bulkValue}
                  onChange={(e) => setBulkValue(e.target.value)}
                  placeholder="Nhập giá trị muốn gán..."
                  className="bg-white border border-indigo-300 rounded-xl px-3 py-1.5 font-semibold min-h-[38px]"
                />
                <button
                  type="button"
                  onClick={handleApplyBulkRowValue}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3.5 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
                >
                  Áp dụng cho {selectedColIds.length > 0 ? `${selectedColIds.length} cột đã chọn` : 'tất cả cột'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => pushMatrixChange(addOrDuplicateMatrixColumn(matrix))}
                className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-3 py-1.5 rounded-xl inline-flex items-center gap-1 min-h-[38px] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Thêm cột mẻ</span>
              </button>
            </div>

            {/* Matrix Grid */}
            <div
              tabIndex={0}
              role="region"
              aria-label="Bảng ma trận khảo sát điều kiện phản ứng"
              className="overflow-x-auto border border-slate-200 rounded-2xl"
            >
              <table className="w-full text-left text-xs border-collapse min-w-[780px]">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="sticky left-0 z-20 bg-slate-900 p-3 w-52 min-w-[200px] border-r border-slate-800">
                      Thông số / Biến khảo sát
                    </th>
                    {matrix.columns.map((col) => {
                      const colChecked = selectedColIds.includes(col.colId);
                      return (
                        <th key={col.colId} className="p-2.5 min-w-[170px] border-r border-slate-800 last:border-r-0">
                          <div className="flex items-center justify-between gap-1">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={colChecked}
                                onChange={(e) =>
                                  setSelectedColIds((prev) =>
                                    e.target.checked
                                      ? [...prev, col.colId]
                                      : prev.filter((id) => id !== col.colId)
                                  )
                                }
                                className="accent-teal-400"
                              />
                              <input
                                type="text"
                                value={col.code}
                                onChange={(e) =>
                                  pushMatrixChange(setMatrixColumnCell(matrix, col.colId, 'code', e.target.value))
                                }
                                className="w-24 bg-slate-800 border border-slate-700 rounded px-2 py-1 font-mono font-extrabold text-teal-300 text-xs"
                              />
                            </label>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title="Nhân bản cột mẻ này"
                                onClick={() =>
                                  pushMatrixChange(addOrDuplicateMatrixColumn(matrix, { duplicateFromColId: col.colId }))
                                }
                                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              {matrix.columns.length > 1 && (
                                <button
                                  type="button"
                                  title="Xóa cột mẻ này"
                                  onClick={() => pushMatrixChange(removeMatrixColumn(matrix, col.colId))}
                                  className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200 bg-white">
                  {/* Per-reagent Chemical Override & Eq Rows */}
                  {matrix.sharedReagents.map((sRow) => {
                    const isSolv = sRow.type === 'solvent' || sRow.type === 'base_acid';
                    const roleLabel =
                      sRow.type === 'solvent'
                        ? 'Dung môi'
                        : sRow.type === 'catalyst'
                        ? 'Xúc tác'
                        : sRow.isLimiting
                        ? 'Chất giới hạn'
                        : 'Tác chất';
                    return (
                      <React.Fragment key={`mrow-${sRow.id}`}>
                        {(isSolv || sRow.type === 'catalyst') && (
                          <tr>
                            <th scope="row" className="sticky left-0 z-10 bg-slate-50 p-2.5 font-bold text-slate-800 border-r border-slate-200">
                              {roleLabel} ({sRow.name || 'Chưa đặt'})
                            </th>
                            {matrix.columns.map((col, idx) => {
                              const rawOverride = col.chemicalByRowId?.[sRow.id];
                              const displayVal =
                                typeof rawOverride === 'object'
                                  ? rawOverride?.name || ''
                                  : rawOverride ?? '';
                              return (
                                <td key={col.colId} className="p-2 border-r border-slate-100">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      value={displayVal}
                                      onChange={(e) => {
                                        const typed = e.target.value;
                                        const libMatch = searchChemicalLibrary(chemicalLibrary, typed);
                                        const payload =
                                          libMatch.exactMatches.length === 1 ? libMatch.exactMatches[0] : typed;
                                        pushMatrixChange(
                                          setMatrixColumnCell(matrix, col.colId, `chem:${sRow.id}`, payload)
                                        );
                                      }}
                                      placeholder={sRow.name || `Nhập ${roleLabel.toLowerCase()}...`}
                                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-semibold min-h-[36px]"
                                    />
                                    {idx < matrix.columns.length - 1 && (
                                      <button
                                        type="button"
                                        title="Sao chép sang các cột bên phải"
                                        onClick={() =>
                                          pushMatrixChange(copyMatrixCellToRight(matrix, col.colId, `chem:${sRow.id}`))
                                        }
                                        className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                                      >
                                        <ArrowRight className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        )}

                        {!isSolv && !sRow.isLimiting && (
                          <tr>
                            <th scope="row" className="sticky left-0 z-10 bg-white p-2.5 font-bold text-slate-800 border-r border-slate-200">
                              Đương lượng Eq · {sRow.name || roleLabel}
                            </th>
                            {matrix.columns.map((col, idx) => (
                              <td key={col.colId} className="p-2 border-r border-slate-100">
                                <div className="flex items-center gap-1">
                                  <DecimalInput
                                    value={col.eqByRowId?.[sRow.id] ?? ''}
                                    onChange={(e) =>
                                      pushMatrixChange(
                                        setMatrixColumnCell(matrix, col.colId, `eq:${sRow.id}`, e.target.value)
                                      )
                                    }
                                    placeholder={sRow.plannedRatio || 'Eq...'}
                                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-mono font-bold text-xs min-h-[36px]"
                                  />
                                  {idx < matrix.columns.length - 1 && (
                                    <button
                                      type="button"
                                      title="Sao chép sang phải"
                                      onClick={() =>
                                        pushMatrixChange(copyMatrixCellToRight(matrix, col.colId, `eq:${sRow.id}`))
                                      }
                                      className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                                    >
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            ))}
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}

                  {/* Scale, Concentration, Temperature, Planned Hours, Stirring Speed, Plan Notes */}
                  {[
                    ['scaleMass', `Quy mô chất giới hạn (${matrix.units.mass})`],
                    ['concentrationM', 'Nồng độ mục tiêu (M)'],
                    ['temperature', 'Nhiệt độ phản ứng (°C)'],
                    ['plannedHours', 'Thời gian dự kiến (giờ)'],
                    ['stirringSpeed', 'Tốc độ khuấy (rpm)'],
                    ['workupNote', 'Dung môi chiết / Xử lý thô'],
                    ['planNotes', 'Ghi chú kế hoạch']
                  ].map(([fieldKey, label]) => (
                    <tr key={fieldKey}>
                      <th scope="row" className="sticky left-0 z-10 bg-white p-2.5 font-bold text-slate-800 border-r border-slate-200">
                        {label}
                      </th>
                      {matrix.columns.map((col, idx) => (
                        <td key={col.colId} className="p-2 border-r border-slate-100">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={col[fieldKey] ?? ''}
                              onChange={(e) =>
                                pushMatrixChange(setMatrixColumnCell(matrix, col.colId, fieldKey, e.target.value))
                              }
                              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono min-h-[36px]"
                            />
                            {idx < matrix.columns.length - 1 && (
                              <button
                                type="button"
                                title="Sao chép sang phải"
                                onClick={() =>
                                  pushMatrixChange(copyMatrixCellToRight(matrix, col.colId, fieldKey))
                                }
                                className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                              >
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}

                  {/* Live Computed Planned Masses Preview Row */}
                  <tr className="bg-teal-50/70 text-teal-950">
                    <th scope="row" className="sticky left-0 z-10 bg-teal-50 p-2.5 font-extrabold text-teal-950 border-r border-teal-200">
                      Lượng dự kiến tính tự động (chỉ để chuẩn bị cân)
                    </th>
                    {evaluation.runs.map((run) => (
                      <td key={run.colId} className="p-2.5 border-r border-teal-100 font-mono tabular-nums text-[11px] space-y-1">
                        {run.experiment.stoichiometry.map((r) => (
                          <div key={r.id}>
                            <strong>{r.name || r.type}:</strong>{' '}
                            {r.plannedMass
                              ? `${formatDecimal(r.plannedMass)} ${matrix.units.mass}`
                              : r.plannedVolume
                              ? `${formatDecimal(r.plannedVolume)} mL`
                              : r.plannedError || '—'}
                          </div>
                        ))}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 4: Batch Reagent Preparation Summary & Pre-create Warnings */}
          {evaluation.prepSummary.items.length > 0 && (
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-3.5 text-xs text-emerald-950">
              <strong className="font-extrabold block mb-1">
                Tổng lượng hóa chất dự kiến cần chuẩn bị cho cả {evaluation.runs.length} mẻ:
              </strong>
              <div className="flex flex-wrap gap-3 font-mono tabular-nums">
                {evaluation.prepSummary.items.map((it) => (
                  <span key={it.key} className="bg-white border border-emerald-200 px-2.5 py-1 rounded-lg font-bold">
                    {it.name}: {it.plannedTotal > 0 ? `${formatDecimal(it.plannedTotal)} ${it.unit}` : '—'}
                  </span>
                ))}
              </div>
            </div>
          )}

          {evaluation.duplicateCodes.length > 0 && (
            <div role="status" className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl p-3 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0" />
              <span>
                Cảnh báo mã trùng: <strong className="font-mono">{evaluation.duplicateCodes.join(', ')}</strong> đã tồn tại hoặc bị trùng giữa các cột.
              </span>
            </div>
          )}

          {feedback && (
            <div
              role={feedback.error ? 'alert' : 'status'}
              className={`rounded-2xl p-3.5 text-xs font-bold border ${
                feedback.error
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
              }`}
            >
              {feedback.message}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addToTodayAfter}
                onChange={(e) => setAddToTodayAfter(e.target.checked)}
                className="w-4 h-4 accent-teal-600"
              />
              <span>Thêm cả loạt vào Hôm nay</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={openCompareAfter}
                onChange={(e) => setOpenCompareAfter(e.target.checked)}
                className="w-4 h-4 accent-indigo-600"
              />
              <span>Mở bảng so sánh ngay sau khi tạo</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeReactionMatrixModal}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-200 min-h-[44px] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleCreateBatch}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white min-h-[44px] flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {busy
                  ? 'Đang lưu...'
                  : alreadySavedIds.size > 0
                  ? `Thử lại ${evaluation.experiments.length - alreadySavedIds.size} mẻ chưa lưu`
                  : `Tạo đồng thời ${evaluation.experiments.length} phản ứng`}
              </span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
