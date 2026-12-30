import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Columns3,
  Download,
  Printer,
  CheckSquare,
  Square,
  AlertTriangle,
  ArrowUpRight,
  X,
  Star,
  Copy,
  BarChart3,
  Image as ImageIcon,
  FileSpreadsheet,
  FileText,
  Beaker
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { downloadBlob } from '../services/downloads.js';
import { formatDecimal } from '../domain/display.js';
import {
  buildRunComparisonMatrix,
  exportRunComparisonCsv
} from '../domain/runComparison.js';
import {
  exportRunComparisonExcelXml,
  exportTopicResearchWordHtml
} from '../domain/synthesisScheme.js';
import { BatchReagentPrepModal } from './ChemicalLibraryModal.jsx';

export function RunComparisonPanel({
  initialSeriesId = '',
  initialSelectedIds = null,
  onOpenExperiment
}) {
  const {
    experiments,
    markOptimalCondition,
    repeatOptimalExperiment
  } = useExperiment();

  const seriesGroups = useMemo(() => {
    const map = new Map();
    for (const exp of experiments) {
      if (!exp || exp.inTrash) continue;
      if (exp.seriesId) {
        if (!map.has(exp.seriesId)) {
          map.set(exp.seriesId, {
            seriesId: exp.seriesId,
            seriesName: exp.seriesName || 'Loạt khảo sát',
            projectName: exp.projectName || '',
            ids: []
          });
        }
        map.get(exp.seriesId).ids.push(exp.id);
      }
    }
    return [...map.values()];
  }, [experiments]);

  const [selectedSeriesFilter, setSelectedSeriesFilter] = useState(initialSeriesId || 'all');
  const [selectedIds, setSelectedIds] = useState(() => {
    if (Array.isArray(initialSelectedIds) && initialSelectedIds.length > 0) {
      return initialSelectedIds;
    }
    if (initialSeriesId && initialSeriesId !== 'all') {
      return experiments.filter((e) => e.seriesId === initialSeriesId).map((e) => e.id);
    }
    const firstSeries = experiments.find((e) => e.seriesId);
    if (firstSeries) {
      return experiments.filter((e) => e.seriesId === firstSeries.seriesId).map((e) => e.id);
    }
    return experiments.slice(0, 4).map((e) => e.id);
  });

  useEffect(() => {
    if (Array.isArray(initialSelectedIds) && initialSelectedIds.length > 0) {
      setSelectedSeriesFilter('all');
      setSelectedIds(initialSelectedIds);
      return;
    }
    if (initialSeriesId && initialSeriesId !== 'all') {
      setSelectedSeriesFilter(initialSeriesId);
      setSelectedIds(experiments.filter((e) => e.seriesId === initialSeriesId).map((e) => e.id));
    }
  }, [initialSeriesId, initialSelectedIds]);

  const [hideIdenticalRows, setHideIdenticalRows] = useState(false);
  const [highlightDifferences, setHighlightDifferences] = useState(true);
  const [showTlcSideBySide, setShowTlcSideBySide] = useState(false);
  const [showYieldChart, setShowYieldChart] = useState(false);
  const [hiddenRowKeys, setHiddenRowKeys] = useState([]);
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [prepModalOpen, setPrepModalOpen] = useState(false);

  // Optimal condition modal
  const [optimalTarget, setOptimalTarget] = useState(null);
  const [optimalReasonInput, setOptimalReasonInput] = useState('');
  const [feedback, setFeedback] = useState(null);

  useDialogKeys({
    active: Boolean(printPreviewOpen || optimalTarget),
    onClose: () => {
      if (optimalTarget) setOptimalTarget(null);
      else setPrintPreviewOpen(false);
    }
  });

  const candidateExperiments = useMemo(() => {
    if (selectedSeriesFilter === 'all') return experiments;
    return experiments.filter((e) => e.seriesId === selectedSeriesFilter);
  }, [experiments, selectedSeriesFilter]);

  const selectedExperiments = useMemo(() => {
    const idSet = new Set(selectedIds);
    return experiments.filter((e) => idSet.has(e.id));
  }, [experiments, selectedIds]);

  const matrix = useMemo(
    () => buildRunComparisonMatrix(selectedExperiments),
    [selectedExperiments]
  );

  const visibleRows = useMemo(() => {
    return matrix.rows.filter((row) => {
      if (hiddenRowKeys.includes(row.key)) return false;
      if (hideIdenticalRows && !row.isDifferent && !['isolatedYieldPercent', 'hplcAreaPercent'].includes(row.key)) {
        return false;
      }
      return true;
    });
  }, [matrix.rows, hiddenRowKeys, hideIdenticalRows]);

  const toggleRunId = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const fileSlug = useMemo(() => {
    const dateStr = new Date().toISOString().slice(0, 10);
    const seriesLabel =
      selectedSeriesFilter !== 'all'
        ? seriesGroups.find((s) => s.seriesId === selectedSeriesFilter)?.seriesName || 'Loat'
        : 'TongHop';
    const safe = seriesLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${safe}_${dateStr}`;
  }, [selectedSeriesFilter, seriesGroups]);

  const handleDownloadCsv = () => {
    if (selectedExperiments.length === 0) return;
    const csvContent = exportRunComparisonCsv(selectedExperiments, { includeBom: true });
    downloadBlob(
      new Blob([csvContent], { type: 'text/csv;charset=utf-8' }),
      `SoSanh_PhanUng_${fileSlug}.csv`
    );
  };

  const handleDownloadExcel = () => {
    if (selectedExperiments.length === 0) return;
    const xml = exportRunComparisonExcelXml(selectedExperiments);
    downloadBlob(
      new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' }),
      `SoSanh_PhanUng_${fileSlug}.xls`
    );
  };

  const handleDownloadWordReport = () => {
    if (selectedExperiments.length === 0) return;
    const html = exportTopicResearchWordHtml({
      topicTitle: 'BÁO CÁO SO SÁNH LOẠT KHẢO SÁT & ĐỀ TÀI HÓA DƯỢC',
      experiments: selectedExperiments
    });
    downloadBlob(
      new Blob(['\uFEFF' + html], { type: 'application/msword;charset=utf-8' }),
      `BaoCao_TongHop_${fileSlug}.doc`
    );
  };

  return (
    <section
      aria-labelledby="run-comparison-heading"
      className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
    >
      {/* Header */}
      <div className="bg-slate-900 text-white px-4 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2.5 bg-indigo-600 rounded-2xl shadow-sm flex-shrink-0">
            <Columns3 className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 id="run-comparison-heading" className="text-base sm:text-lg font-extrabold text-white">
              So Sánh Kết Quả Nghiên Cứu & Báo Cáo Loạt ({selectedExperiments.length} mẻ)
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Tách biệt Hiệu suất thô · Hiệu suất tinh chế SPC · Assay % w/w · HPLC area% · Tự động tô thông số khác biệt (Δ) & đánh dấu cao nhất
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={selectedExperiments.length === 0}
            onClick={() => setPrepModalOpen(true)}
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-teal-200 border border-slate-700 text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <Beaker className="w-4 h-4" />
            <span>Tổng hóa chất loạt</span>
          </button>

          <button
            type="button"
            disabled={selectedExperiments.length === 0}
            onClick={handleDownloadCsv}
            className="bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            disabled={selectedExperiments.length === 0}
            onClick={handleDownloadExcel}
            className="bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Excel (.xls)</span>
          </button>

          <button
            type="button"
            disabled={selectedExperiments.length === 0}
            onClick={handleDownloadWordReport}
            className="bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-white text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>Word (.doc)</span>
          </button>

          <button
            type="button"
            disabled={selectedExperiments.length === 0}
            onClick={() => setPrintPreviewOpen(true)}
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white border border-slate-700 text-xs font-bold px-3 py-2.5 rounded-xl flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>In A4 / PDF</span>
          </button>
        </div>
      </div>

      {/* Controls & Selector */}
      <div className="p-4 sm:p-5 space-y-4">
        {feedback && (
          <div
            role={feedback.error ? 'alert' : 'status'}
            className={`rounded-2xl px-4 py-3 text-xs font-bold border ${
              feedback.error
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-emerald-50 border-emerald-300 text-emerald-950'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-bold text-slate-700">Lọc theo loạt:</label>
              <select
                value={selectedSeriesFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedSeriesFilter(val);
                  if (val !== 'all') {
                    const grp = seriesGroups.find((s) => s.seriesId === val);
                    if (grp) setSelectedIds(grp.ids);
                  }
                }}
                className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 min-h-[40px]"
              >
                <option value="all">Tất cả dự án — chọn tự do ({experiments.length})</option>
                {seriesGroups.map((grp) => (
                  <option key={grp.seriesId} value={grp.seriesId}>
                    Loạt: {grp.seriesName} ({grp.ids.length} mẻ)
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setSelectedIds(candidateExperiments.map((e) => e.id))}
                className="text-xs font-bold text-teal-800 hover:underline px-2 py-1 cursor-pointer"
              >
                Chọn hết nhóm này
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-xs font-semibold text-slate-600 hover:underline px-2 py-1 cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>

            {/* Analysis View Toggles */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 bg-white border border-slate-200 px-2.5 py-1.5 rounded-xl min-h-[38px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={highlightDifferences}
                  onChange={(e) => setHighlightDifferences(e.target.checked)}
                  className="accent-indigo-600"
                />
                <span>Tô thông số khác biệt (Δ)</span>
              </label>

              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 bg-white border border-slate-200 px-2.5 py-1.5 rounded-xl min-h-[38px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideIdenticalRows}
                  onChange={(e) => setHideIdenticalRows(e.target.checked)}
                  className="accent-teal-600"
                />
                <span>Ẩn dòng giống nhau</span>
              </label>

              <button
                type="button"
                onClick={() => setShowTlcSideBySide((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border font-bold inline-flex items-center gap-1.5 min-h-[38px] cursor-pointer ${
                  showTlcSideBySide
                    ? 'bg-sky-600 text-white border-sky-700'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>So ảnh TLC</span>
              </button>

              <button
                type="button"
                onClick={() => setShowYieldChart((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border font-bold inline-flex items-center gap-1.5 min-h-[38px] cursor-pointer ${
                  showYieldChart
                    ? 'bg-emerald-700 text-white border-emerald-800'
                    : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Biểu đồ khảo sát</span>
              </button>

              <button
                type="button"
                onClick={() => setShowColumnPicker((v) => !v)}
                className="px-3 py-1.5 rounded-xl border bg-white text-slate-800 border-slate-200 hover:bg-slate-100 font-semibold min-h-[38px] cursor-pointer"
              >
                Chọn chỉ tiêu ({matrix.rows.length - hiddenRowKeys.length}/{matrix.rows.length})
              </button>
            </div>
          </div>

          {showColumnPicker && (
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap gap-2 text-xs">
              {matrix.rows.map((r) => {
                const shown = !hiddenRowKeys.includes(r.key);
                return (
                  <label key={r.key} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shown}
                      onChange={() =>
                        setHiddenRowKeys((prev) =>
                          shown ? [...prev, r.key] : prev.filter((k) => k !== r.key)
                        )
                      }
                      className="accent-teal-600"
                    />
                    <span>{r.label}</span>
                  </label>
                );
              })}
            </div>
          )}

          {/* Experiment Chip Selector */}
          <div className="flex flex-wrap gap-2">
            {candidateExperiments.map((exp) => {
              const checked = selectedIds.includes(exp.id);
              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => toggleRunId(exp.id)}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 min-h-[42px] cursor-pointer transition-colors ${
                    checked
                      ? 'bg-teal-50 border-teal-400 text-teal-950 font-bold'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-teal-700 flex-shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400 flex-shrink-0" />
                  )}
                  <span className="font-mono tabular-nums font-extrabold">{exp.code}</span>
                  {exp.optimalCondition?.isOptimal && <Star className="w-3.5 h-3.5 text-amber-600 fill-amber-500" />}
                  <span className="truncate max-w-[160px]">{exp.conditionLabel || exp.title}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional SVG Yield & HPLC Bar Chart */}
        {showYieldChart && matrix.columns.length > 0 && (
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Biểu đồ đối chiếu Hiệu suất tinh chế SPC (%) và Độ tinh khiết HPLC (area%)
            </h3>
            <div className="space-y-2.5">
              {matrix.columns.map((col) => {
                const yVal = col.isolatedYieldPercent;
                const hVal = col.hplcAreaPercent;
                return (
                  <div key={col.id} className="grid grid-cols-12 items-center gap-2 text-xs">
                    <div className="col-span-3 sm:col-span-2 font-mono font-extrabold text-slate-900 truncate">
                      {col.code}
                    </div>
                    <div className="col-span-9 sm:col-span-10 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-16 text-[11px] text-emerald-900 font-bold">HS SPC:</span>
                        {yVal != null ? (
                          <div className="flex-1 flex items-center gap-2">
                            <div
                              className="h-3.5 rounded bg-emerald-600"
                              style={{ width: `${Math.min(100, Math.max(3, yVal))}%` }}
                            />
                            <span className="font-mono tabular-nums font-bold text-emerald-950">
                              {formatDecimal(yVal)}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Chưa đo</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-16 text-[11px] text-indigo-900 font-bold">HPLC:</span>
                        {hVal != null ? (
                          <div className="flex-1 flex items-center gap-2">
                            <div
                              className="h-3.5 rounded bg-indigo-600"
                              style={{ width: `${Math.min(100, Math.max(3, hVal))}%` }}
                            />
                            <span className="font-mono tabular-nums font-bold text-indigo-950">
                              {formatDecimal(hVal)}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Chưa đo</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Optional Side-by-Side TLC Image Strip */}
        {showTlcSideBySide && matrix.columns.length > 0 && (
          <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-3">
            <h3 className="text-xs sm:text-sm font-extrabold text-teal-300">
              Đối chiếu hình ảnh bản TLC mới nhất giữa các mẻ
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              {matrix.columns.map((col) => {
                const img =
                  col.latestTlcImages?.uv254 ||
                  col.latestTlcImages?.uv365 ||
                  col.latestTlcImages?.reagent ||
                  null;
                return (
                  <div key={col.id} className="bg-slate-800 border border-slate-700 rounded-xl p-2.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-extrabold text-teal-300">{col.code}</span>
                      <span className="text-[11px] text-slate-300 truncate max-w-[130px]">
                        {col.latestTlcEluent || 'Chưa ghi hệ'}
                      </span>
                    </div>
                    {img ? (
                      <img
                        src={img}
                        alt={`TLC ${col.code}`}
                        loading="lazy"
                        className="w-full h-36 object-contain rounded-lg bg-black"
                      />
                    ) : (
                      <div className="h-36 rounded-lg border border-dashed border-slate-700 flex items-center justify-center text-slate-400 text-[11px]">
                        Chưa có ảnh TLC
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Side-by-Side Comparison Table */}
        {matrix.columns.length === 0 ? (
          <div className="text-center py-10 bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-xs sm:text-sm text-slate-600">
            Hãy tích chọn ít nhất 1–2 phản ứng ở phía trên để đặt cạnh nhau so sánh.
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Bảng so sánh các lần chạy song song"
            className="overflow-x-auto rounded-2xl border border-slate-200 focus:outline-2 focus:outline-teal-600"
          >
            <table className="w-full text-left text-xs sm:text-sm border-collapse min-w-[680px]">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th
                    scope="col"
                    className="sticky left-0 z-20 bg-slate-900 p-3.5 font-bold w-56 min-w-[200px] border-r border-slate-800"
                  >
                    Chỉ tiêu thực nghiệm
                  </th>
                  {matrix.columns.map((col) => (
                    <th
                      key={col.id}
                      scope="col"
                      className="p-3.5 min-w-[195px] border-r border-slate-800 last:border-r-0 align-top space-y-2"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono tabular-nums text-xs font-extrabold bg-teal-400 text-teal-950 px-2 py-0.5 rounded">
                          {col.code}
                        </span>
                        {onOpenExperiment && (
                          <button
                            type="button"
                            onClick={() => onOpenExperiment(col.id)}
                            className="text-[11px] text-teal-300 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <span>Mở</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <div className="font-bold text-xs text-slate-100 line-clamp-2">
                        {col.title}
                      </div>
                      {/* Researcher Optimal Condition & Repeat Controls */}
                      <div className="flex flex-wrap gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setOptimalTarget(col);
                            setOptimalReasonInput(col.optimalReason || '');
                          }}
                          className={`text-[11px] font-bold px-2 py-1 rounded-lg inline-flex items-center gap-1 min-h-[32px] cursor-pointer ${
                            col.isOptimal
                              ? 'bg-amber-400 text-amber-950'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                          }`}
                        >
                          <Star className="w-3 h-3" />
                          <span>{col.isOptimal ? 'Tối ưu' : 'Chọn tối ưu'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const repeated = await repeatOptimalExperiment(col.id, { addToToday: true });
                              setFeedback({
                                error: false,
                                message: `Đã tạo mẻ lặp lại ${repeated.code} (liên kết nguồn từ ${col.code}) và đưa vào Hôm nay.`
                              });
                            } catch (err) {
                              setFeedback({ error: true, message: err.message });
                            }
                          }}
                          title="Tạo phản ứng lặp lại từ điều kiện của mẻ này"
                          className="text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-teal-200 border border-slate-700 px-2 py-1 rounded-lg inline-flex items-center gap-1 min-h-[32px] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Lặp lại</span>
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 bg-white">
                {visibleRows.map((row) => {
                  const isDiffHighlighted = highlightDifferences && row.isDifferent;
                  const rowBg =
                    row.highlight === 'yield'
                      ? 'bg-emerald-50/70 text-emerald-950 font-bold'
                      : row.highlight === 'hplc'
                      ? 'bg-indigo-50/60 text-indigo-950 font-semibold'
                      : row.highlight === 'assay'
                      ? 'bg-amber-50/70 text-amber-950 font-semibold'
                      : row.key === 'rfWarning'
                      ? 'bg-rose-50/60 text-rose-900'
                      : isDiffHighlighted
                      ? 'bg-sky-50/50 text-sky-950'
                      : '';
                  const thBg =
                    row.highlight === 'yield'
                      ? 'bg-emerald-50 text-emerald-950'
                      : row.highlight === 'hplc'
                      ? 'bg-indigo-50 text-indigo-950'
                      : row.highlight === 'assay'
                      ? 'bg-amber-50 text-amber-950'
                      : row.key === 'rfWarning'
                      ? 'bg-rose-50 text-rose-900'
                      : isDiffHighlighted
                      ? 'bg-sky-50 text-sky-950'
                      : 'bg-white text-slate-800';

                  return (
                    <tr key={row.key} className={rowBg || 'hover:bg-slate-50/70'}>
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 p-3 font-bold border-r border-slate-200 align-top ${thBg}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span>{row.label}</span>
                          {isDiffHighlighted && (
                            <span
                              title="Thông số khác nhau giữa các mẻ đang chọn"
                              className="font-mono text-[10px] font-extrabold bg-sky-200 text-sky-950 px-1.5 py-0.5 rounded"
                            >
                              Δ Khác
                            </span>
                          )}
                        </div>
                      </th>
                      {matrix.columns.map((col) => {
                        const val = row.getValue(col);
                        const isBestYield =
                          row.key === 'isolatedYieldPercent' &&
                          matrix.highlights?.bestYieldColumnIds?.includes(col.id);
                        const isBestHplc =
                          row.key === 'hplcAreaPercent' &&
                          matrix.highlights?.bestHplcColumnIds?.includes(col.id);

                        return (
                          <td
                            key={col.id}
                            className={`p-3 border-r border-slate-100 last:border-r-0 align-top ${
                              row.numeric ? 'font-mono tabular-nums' : ''
                            }`}
                          >
                            {val != null && val !== '' ? (
                              <div className="space-y-1">
                                <span>{val}</span>
                                {isBestYield && (
                                  <span className="ml-1.5 inline-block text-[10px] font-sans font-extrabold bg-emerald-200 text-emerald-950 px-2 py-0.5 rounded-full">
                                    ★ Cao nhất
                                  </span>
                                )}
                                {isBestHplc && (
                                  <span className="ml-1.5 inline-block text-[10px] font-sans font-extrabold bg-indigo-200 text-indigo-950 px-2 py-0.5 rounded-full">
                                    ◆ Cao nhất
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-300 select-none" aria-label="Chưa đo">
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-2xl p-3 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
          <span>
            <strong>Quy tắc toàn vẹn dữ liệu Hóa Dược:</strong> Các ô chưa cân hoặc chưa chạy phổ được để trống hoàn toàn khi xuất CSV/Excel/PDF (không ghi 0%). Hiệu suất cắn thô, hiệu suất phân lập SPC (%), HPLC (area%) và Assay (% w/w) luôn nằm ở các dòng độc lập. Hệ số Rf chỉ được đặt trên cùng một dòng so sánh khi khớp hệ dung môi rửa giải và đúng lane của phản ứng.
          </span>
        </div>
      </div>

      {/* OPTIMAL CONDITION RATIONALE MODAL */}
      {optimalTarget && (
        <div className="fixed inset-0 z-[130] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs" onClick={() => setOptimalTarget(null)} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await markOptimalCondition(optimalTarget.id, {
                  isOptimal: true,
                  reason: optimalReasonInput
                });
                setOptimalTarget(null);
              } catch (err) {
                setFeedback({ error: true, message: err.message });
              }
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Đánh dấu điều kiện phản ứng tối ưu"
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <h3 className="font-extrabold text-base text-slate-900">
              Đánh dấu điều kiện tối ưu · <span className="font-mono text-teal-800">{optimalTarget.code}</span>
            </h3>
            <label className="block text-xs font-bold text-slate-700">
              Lý do lựa chọn điều kiện này (VD: Hiệu suất 84%, HPLC 99,1%, dễ tinh chế)
              <textarea
                rows={3}
                value={optimalReasonInput}
                onChange={(e) => setOptimalReasonInput(e.target.value)}
                placeholder="Ghi căn cứ hóa học & thực nghiệm để lưu vào báo cáo đề tài..."
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl p-3 text-xs"
              />
            </label>
            <div className="flex items-center justify-between pt-2">
              {optimalTarget.isOptimal ? (
                <button
                  type="button"
                  onClick={async () => {
                    await markOptimalCondition(optimalTarget.id, { isOptimal: false });
                    setOptimalTarget(null);
                  }}
                  className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
                >
                  Bỏ đánh dấu tối ưu
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => setOptimalTarget(null)} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
                  Hủy
                </button>
                <button type="submit" className="px-5 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-amber-950 min-h-[44px] cursor-pointer">
                  Lưu đánh dấu tối ưu
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <BatchReagentPrepModal
        targetExperiments={selectedExperiments}
        isOpen={prepModalOpen}
        onClose={() => setPrepModalOpen(false)}
      />

      {/* PRINTABLE A4 / PDF SERIES REPORT PORTAL */}
      {printPreviewOpen &&
        createPortal(
          <article
            aria-label="Báo cáo so sánh theo loạt phản ứng"
            className="experiment-report report-preview report-full"
          >
            <div className="report-preview-controls no-print">
              <span>Báo cáo tổng hợp theo loạt ({matrix.columns.length} phản ứng) · Esc để đóng</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => window.print()}>
                  In / Lưu PDF
                </button>
                <button type="button" onClick={() => setPrintPreviewOpen(false)}>
                  <X className="w-4 h-4 inline mr-1" />
                  Đóng
                </button>
              </div>
            </div>

            <header>
              <p className="report-eyebrow">SỔ TAY NGHIÊN CỨU · TỔNG HỢP HÓA DƯỢC</p>
              <h1>BÁO CÁO SO SÁNH LOẠT PHẢN ỨNG</h1>
              <p>
                {selectedSeriesFilter !== 'all'
                  ? `Loạt phản ứng: ${
                      seriesGroups.find((s) => s.seriesId === selectedSeriesFilter)?.seriesName || ''
                    }`
                  : `Tổng hợp ${matrix.columns.length} lần chạy đã chọn`}{' '}
                · Ngày xuất: {new Date().toLocaleDateString('vi-VN')}
              </p>
            </header>

            <table>
              <thead>
                <tr>
                  <th>Chỉ tiêu so sánh</th>
                  {matrix.columns.map((col) => (
                    <th key={col.id}>
                      {col.code}
                      <br />
                      <small>{col.title}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.key}>
                    <th>{row.label}</th>
                    {matrix.columns.map((col) => {
                      const val = row.getValue(col);
                      return <td key={col.id}>{val != null && val !== '' ? val : ''}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>

            <footer>
              <div>
                <strong>Người tổng hợp</strong>
                <p>{selectedExperiments[0]?.researcher || '________________________'}</p>
                <small>Ký, ghi rõ họ tên</small>
              </div>
              <div>
                <strong>Giảng viên / Người kiểm tra</strong>
                <p>________________________</p>
                <small>Ký, ghi rõ họ tên</small>
              </div>
            </footer>
          </article>,
          document.body
        )}
    </section>
  );
}
