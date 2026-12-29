import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Columns3,
  Download,
  Printer,
  CheckSquare,
  Square,
  AlertCircle,
  ArrowUpRight
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useAuth } from '../context/AuthContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { downloadBlob } from '../services/downloads.js';
import {
  buildRunComparisonMatrix,
  exportRunComparisonCsv
} from '../domain/runComparison.js';

export function RunComparisonPanel({ initialSeriesId = '', onOpenExperiment }) {
  const { experiments } = useExperiment();
  const { currentUser } = useAuth();

  const [selectedSeriesFilter, setSelectedSeriesFilter] = useState(initialSeriesId || 'all');
  const [selectedIds, setSelectedIds] = useState([]);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const seriesGroups = useMemo(() => {
    const map = new Map();
    for (const exp of experiments) {
      if (exp.seriesId && exp.seriesName) {
        if (!map.has(exp.seriesId)) {
          map.set(exp.seriesId, {
            seriesId: exp.seriesId,
            seriesName: exp.seriesName,
            ids: []
          });
        }
        map.get(exp.seriesId).ids.push(exp.id);
      }
    }
    return [...map.values()];
  }, [experiments]);

  useEffect(() => {
    if (initialSeriesId) {
      setSelectedSeriesFilter(initialSeriesId);
      const grp = seriesGroups.find((s) => s.seriesId === initialSeriesId);
      if (grp) {
        setSelectedIds(grp.ids);
        return;
      }
    }
    if (selectedIds.length === 0 && experiments.length > 0) {
      if (seriesGroups.length > 0) {
        setSelectedSeriesFilter(seriesGroups[0].seriesId);
        setSelectedIds(seriesGroups[0].ids.slice(0, 6));
      } else {
        setSelectedIds(experiments.slice(0, 4).map((e) => e.id));
      }
    }
  }, [initialSeriesId, experiments.length]);

  useDialogKeys({
    active: pdfPreviewOpen,
    onClose: () => setPdfPreviewOpen(false)
  });

  const candidateExperiments = useMemo(() => {
    if (selectedSeriesFilter === 'all') return experiments;
    return experiments.filter((e) => e.seriesId === selectedSeriesFilter);
  }, [experiments, selectedSeriesFilter]);

  const selectedRuns = useMemo(() => {
    const idSet = new Set(selectedIds);
    return experiments.filter((e) => idSet.has(e.id));
  }, [experiments, selectedIds]);

  const matrix = useMemo(
    () => buildRunComparisonMatrix(selectedRuns),
    [selectedRuns]
  );

  const toggleRunId = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleExportCsv = () => {
    if (selectedRuns.length === 0) return;
    const csvContent = exportRunComparisonCsv(selectedRuns, { includeBom: true });
    const fileTag =
      selectedSeriesFilter !== 'all'
        ? seriesGroups.find((s) => s.seriesId === selectedSeriesFilter)?.seriesName || 'Loat'
        : 'SoSanh';
    const safeName = fileTag.replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadBlob(
      new Blob([csvContent], { type: 'text/csv;charset=utf-8' }),
      `MedChem_SoSanh_${safeName}_${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  return (
    <section className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
      {/* Header */}
      <div className="bg-slate-900 text-white px-4 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-600 rounded-2xl">
            <Columns3 className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              So Sánh Các Lần Chạy (A / B / C) & Báo Cáo Theo Loạt
            </h2>
            <p className="text-xs text-slate-300">
              Tách riêng Hiệu suất phân lập, HPLC area% và Assay % khối lượng · Ô chưa đo để trống · Chỉ đối chiếu Rf cùng hệ dung môi
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={selectedRuns.length === 0}
            onClick={handleExportCsv}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-3.5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Xuất CSV ({selectedRuns.length})</span>
          </button>

          <button
            type="button"
            disabled={selectedRuns.length === 0}
            onClick={() => setPdfPreviewOpen(true)}
            className="bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-900 px-3.5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <Printer className="w-4 h-4 text-indigo-700" />
            <span>Báo cáo loạt / PDF</span>
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-5">
        {/* Series Filter & Run Checkboxes */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-800">Chọn theo loạt phản ứng:</span>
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
                <option value="all">Tất cả phản ứng ({experiments.length})</option>
                {seriesGroups.map((grp) => (
                  <option key={grp.seriesId} value={grp.seriesId}>
                    Loạt: {grp.seriesName} ({grp.ids.length} mẻ)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedIds(candidateExperiments.map((e) => e.id))}
                className="font-bold text-teal-800 hover:underline px-2 py-1 cursor-pointer"
              >
                Chọn hết nhóm này
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="font-semibold text-slate-600 hover:underline px-2 py-1 cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>
          </div>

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
                  <span className="truncate max-w-[160px]">
                    {exp.conditionLabel || exp.title}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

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
                      className="p-3.5 min-w-[180px] border-r border-slate-800 last:border-r-0 align-top"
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
                      <div className="font-bold text-xs text-slate-100 mt-1.5 line-clamp-2">
                        {col.title}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {matrix.rows.map((row) => {
                  const rowBg =
                    row.highlight === 'yield'
                      ? 'bg-emerald-50/70 text-emerald-950 font-bold'
                      : row.highlight === 'hplc'
                      ? 'bg-indigo-50/60 text-indigo-950 font-semibold'
                      : row.highlight === 'assay'
                      ? 'bg-amber-50/70 text-amber-950 font-semibold'
                      : row.key === 'rfWarning'
                      ? 'bg-rose-50/60 text-rose-900'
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
                      : 'bg-white text-slate-800';

                  return (
                    <tr key={row.key} className={rowBg || 'hover:bg-slate-50/70'}>
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 p-3 font-bold border-r border-slate-200 align-top ${thBg}`}
                      >
                        {row.label}
                      </th>
                      {matrix.columns.map((col) => {
                        const val = row.getValue(col);
                        return (
                          <td
                            key={col.id}
                            className={`p-3 border-r border-slate-100 last:border-r-0 align-top ${
                              row.numeric ? 'font-mono tabular-nums' : ''
                            }`}
                          >
                            {val != null && val !== '' ? (
                              val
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

        <div className="text-[11px] text-slate-500 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-teal-700 flex-shrink-0 mt-0.5" />
          <span>
            Quy ước báo cáo Hóa Dược: <strong>Hiệu suất phân lập (%)</strong>, <strong>HPLC (area%)</strong> và <strong>Assay (% khối lượng)</strong> luôn tách riêng 3 hàng độc lập. Các ô chưa đo giữ trống khi xuất CSV và không quy về 0. <strong>Rf</strong> chỉ được đặt cùng hàng khi đã ghi rõ cùng hệ dung môi rửa giải.
          </span>
        </div>
      </div>

      {/* PRINTABLE / PDF SERIES REPORT PORTAL */}
      {pdfPreviewOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <article
            aria-label="Báo cáo so sánh theo loạt phản ứng"
            className="experiment-report report-preview report-full"
          >
            <div className="report-preview-controls no-print">
              <span>Xem trước Báo cáo so sánh theo loạt ({matrix.columns.length} lần chạy) · Esc để đóng</span>
              <button type="button" onClick={() => window.print()}>
                In / Lưu PDF
              </button>
              <button type="button" onClick={() => setPdfPreviewOpen(false)}>
                Đóng
              </button>
            </div>

            <header>
              <p className="report-eyebrow">SỔ TAY NGHIÊN CỨU · TỔNG HỢP HÓA DƯỢC</p>
              <h1>BÁO CÁO SO SÁNH LOẠT PHẢN ỨNG</h1>
              <p>
                {selectedSeriesFilter !== 'all'
                  ? `Loạt khảo sát: ${seriesGroups.find((s) => s.seriesId === selectedSeriesFilter)?.seriesName || ''}`
                  : `Tổng hợp đối chiếu ${matrix.columns.length} lần chạy thực nghiệm`}
              </p>
            </header>

            <dl className="report-metadata">
              <div>
                <dt>Người lập báo cáo</dt>
                <dd>{currentUser?.displayName || currentUser?.email || 'Nghiên cứu viên'}</dd>
              </div>
              <div>
                <dt>Ngày xuất báo cáo</dt>
                <dd>{new Date().toLocaleDateString('vi-VN')}</dd>
              </div>
              <div>
                <dt>Các mã phản ứng đối chiếu</dt>
                <dd>{matrix.columns.map((c) => c.code).join(', ')}</dd>
              </div>
              <div>
                <dt>Hệ dung môi TLC ghi nhận</dt>
                <dd>{matrix.eluentSystems.length > 0 ? matrix.eluentSystems.join('; ') : 'Chưa ghi nhận'}</dd>
              </div>
            </dl>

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
                {matrix.rows.map((row) => (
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

            <p className="report-note">
              Ghi chú khoa học: Các ô để trống biểu thị thông số chưa thực hiện phép đo (không mặc định bằng 0). Hiệu suất phân lập sản phẩm chính (SPC), độ tinh khiết sắc ký lỏng (HPLC area%) và hàm lượng định lượng (Assay % w/w) được giữ độc lập. Giá trị Rf chỉ đối chiếu trực tiếp trên cùng hệ dung môi rửa giải đã khai báo.
            </p>

            <footer>
              <div>
                <strong>Người thực hiện</strong>
                <p>{currentUser?.displayName || '________________________'}</p>
                <small>Ký, ghi rõ họ tên</small>
              </div>
              <div>
                <strong>Người kiểm tra / Hướng dẫn</strong>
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
