import React, { useState, useMemo } from 'react';
import {
  Beaker,
  X,
  Plus,
  Search,
  Trash2,
  GitMerge,
  Scale,
  Download,
  AlertTriangle,
  Sparkles
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { DecimalInput } from './DecimalInput.jsx';
import { formatDecimal } from '../domain/display.js';
import { downloadBlob } from '../services/downloads.js';
import {
  aggregateBatchReagentPreparation,
  buildScaledExperimentDraft,
  extractCandidateChemicalsFromExperiments,
  previewMergeChemicalEntries,
  searchChemicalLibrary
} from '../domain/chemicalLibrary.js';

export function ChemicalLibraryModal() {
  const {
    experiments,
    chemicalLibrary,
    chemLibraryModalOpen,
    setChemLibraryModalOpen,
    saveChemicalToLibrary,
    deleteChemicalFromLibrary,
    mergeChemicalsInLibrary,
    addSynthesizedProductToLibrary
  } = useExperiment();

  const [query, setQuery] = useState('');
  const [editingEntry, setEditingEntry] = useState(null);
  const [form, setForm] = useState({
    name: '',
    aliases: '',
    internalCode: '',
    formula: '',
    mw: '',
    cas: '',
    smiles: '',
    saltHydrateForm: '',
    defaultType: 'reagent',
    density: '',
    lotNumber: '',
    supplier: '',
    labelPurity: '100',
    availableAmount: '',
    unit: 'g'
  });
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeSecondaryId, setMergeSecondaryId] = useState('');
  const [feedback, setFeedback] = useState(null);

  useDialogKeys({
    active: Boolean(chemLibraryModalOpen),
    onClose: () => setChemLibraryModalOpen(false)
  });

  const searchRes = useMemo(
    () => searchChemicalLibrary(chemicalLibrary, query),
    [chemicalLibrary, query]
  );

  const pastCandidates = useMemo(
    () => extractCandidateChemicalsFromExperiments(experiments, chemicalLibrary),
    [experiments, chemicalLibrary]
  );

  const mergePreview = useMemo(() => {
    if (!mergePrimaryId || !mergeSecondaryId || mergePrimaryId === mergeSecondaryId) return null;
    const p = chemicalLibrary.find((c) => c.id === mergePrimaryId);
    const s = chemicalLibrary.find((c) => c.id === mergeSecondaryId);
    if (!p || !s) return null;
    return previewMergeChemicalEntries(p, s);
  }, [chemicalLibrary, mergePrimaryId, mergeSecondaryId]);

  if (!chemLibraryModalOpen) return null;

  const startEdit = (entry) => {
    const firstLot = entry.lots?.[0] || {};
    setEditingEntry(entry);
    setForm({
      name: entry.name || '',
      aliases: (entry.aliases || []).join(', '),
      internalCode: entry.internalCode || '',
      formula: entry.formula || '',
      mw: entry.mw || '',
      cas: entry.cas || '',
      smiles: entry.smiles || '',
      saltHydrateForm: entry.saltHydrateForm || '',
      defaultType: entry.defaultType || 'reagent',
      density: entry.density || '',
      lotNumber: firstLot.lotNumber || '',
      supplier: firstLot.supplier || '',
      labelPurity: firstLot.labelPurity || '100',
      availableAmount: firstLot.availableAmount || '',
      unit: firstLot.unit || 'g'
    });
  };

  const resetForm = () => {
    setEditingEntry(null);
    setForm({
      name: '',
      aliases: '',
      internalCode: '',
      formula: '',
      mw: '',
      cas: '',
      smiles: '',
      saltHydrateForm: '',
      defaultType: 'reagent',
      density: '',
      lotNumber: '',
      supplier: '',
      labelPurity: '100',
      availableAmount: '',
      unit: 'g'
    });
  };

  const handleSave = (e) => {
    e.preventDefault();
    try {
      const saved = saveChemicalToLibrary({
        id: editingEntry?.id,
        ...form,
        lots:
          form.lotNumber || form.supplier || form.availableAmount || form.labelPurity !== '100'
            ? [
                {
                  lotNumber: form.lotNumber,
                  supplier: form.supplier,
                  labelPurity: form.labelPurity || '100',
                  availableAmount: form.availableAmount,
                  unit: form.unit
                }
              ]
            : []
      });
      setFeedback({ error: false, message: `Đã lưu "${saved.name}" vào thư viện cá nhân.` });
      resetForm();
    } catch (err) {
      setFeedback({ error: true, message: err.message });
    }
  };

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-3 sm:p-5">
      <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs" onClick={() => setChemLibraryModalOpen(false)} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Thư viện hóa chất cá nhân"
        className="relative z-10 bg-white rounded-3xl max-w-5xl w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-teal-600 rounded-xl">
              <Beaker className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold">
                Thư Viện Hóa Chất & Sản Phẩm Trung Gian Cá Nhân ({chemicalLibrary.length})
              </h2>
              <p className="text-xs text-slate-300">
                Gợi ý tự động khi nhập bảng cân đong & ma trận · Lưu bản chụp vào mẻ để sửa thư viện không làm đổi kết quả lịch sử
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setChemLibraryModalOpen(false)}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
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

          {/* Add / Edit Chemical Form */}
          <form onSubmit={handleSave} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-slate-900">
                {editingEntry ? `Chỉnh sửa: ${editingEntry.name}` : '+ Thêm hóa chất vào thư viện cá nhân'}
              </h3>
              {editingEntry && (
                <button type="button" onClick={resetForm} className="text-teal-800 font-bold hover:underline cursor-pointer">
                  Hủy sửa / Tạo mới
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Tên chất (*) VD: EDC.HCl"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold min-h-[42px]"
              />
              <input
                type="text"
                value={form.aliases}
                onChange={(e) => setForm({ ...form, aliases: e.target.value })}
                placeholder="Tên viết tắt (phân cách dấu phẩy)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
              />
              <input
                type="text"
                value={form.formula}
                onChange={(e) => setForm({ ...form, formula: e.target.value })}
                placeholder="Công thức phân tử (VD: C8H18N3Cl)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
              <DecimalInput
                value={form.mw}
                onChange={(e) => setForm({ ...form, mw: e.target.value })}
                placeholder="MW (g/mol) VD: 191,70"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[42px]"
              />
              <input
                type="text"
                value={form.cas}
                onChange={(e) => setForm({ ...form, cas: e.target.value })}
                placeholder="Số CAS (VD: 25952-53-8)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
              <input
                type="text"
                value={form.saltHydrateForm}
                onChange={(e) => setForm({ ...form, saltHydrateForm: e.target.value })}
                placeholder="Dạng muối/hydrat (VD: Khan / .H2O)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
              />
              <select
                value={form.defaultType}
                onChange={(e) => setForm({ ...form, defaultType: e.target.value })}
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold min-h-[42px]"
              >
                <option value="starting_material">Chất đầu (SM)</option>
                <option value="reagent">Tác chất (Reagent)</option>
                <option value="catalyst">Xúc tác (Catalyst)</option>
                <option value="solvent">Dung môi (Solvent)</option>
                <option value="base_acid">Dung dịch Acid/Base</option>
              </select>
              <input
                type="text"
                value={form.smiles}
                onChange={(e) => setForm({ ...form, smiles: e.target.value })}
                placeholder="SMILES (tùy chọn)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
              <input
                type="text"
                value={form.lotNumber}
                onChange={(e) => setForm({ ...form, lotNumber: e.target.value })}
                placeholder="Số lô (Lot #)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
              <input
                type="text"
                value={form.supplier}
                onChange={(e) => setForm({ ...form, supplier: e.target.value })}
                placeholder="Hãng / Nguồn"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
              />
              <DecimalInput
                value={form.labelPurity}
                onChange={(e) => setForm({ ...form, labelPurity: e.target.value })}
                placeholder="Độ sạch nhãn (%)"
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
              />
              <button
                type="submit"
                className="bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl px-4 py-2 min-h-[42px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{editingEntry ? 'Cập nhật chất' : 'Lưu vào thư viện'}</span>
              </button>
            </div>
          </form>

          {/* Quick Import from Past Experiments & Self-Synthesized Products */}
          {(pastCandidates.length > 0 || experiments.some((e) => !e.inTrash && (e.samples || []).length > 0)) && (
            <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-3 text-teal-950 text-xs">
              <h4 className="font-extrabold flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-teal-700" />
                <span>Lưu nhanh hóa chất từ thí nghiệm cũ & sản phẩm tự tổng hợp</span>
              </h4>
              {pastCandidates.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {pastCandidates.slice(0, 12).map((cand) => (
                    <button
                      key={cand.key}
                      type="button"
                      onClick={() => {
                        saveChemicalToLibrary(cand);
                        setFeedback({ error: false, message: `Đã lưu "${cand.name}" từ ${cand.sourceExperimentCode}.` });
                      }}
                      className="bg-white hover:bg-teal-100 text-teal-950 border border-teal-300 px-2.5 py-1.5 rounded-xl font-semibold min-h-[36px] cursor-pointer"
                    >
                      + {cand.name} {cand.mw ? `(MW ${cand.mw})` : ''}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                {experiments
                  .filter((e) => !e.inTrash && (e.samples || []).length > 0)
                  .flatMap((exp) =>
                    (exp.samples || []).map((smp) => ({ exp, smp }))
                  )
                  .slice(0, 8)
                  .map(({ exp, smp }) => (
                    <button
                      key={smp.id}
                      type="button"
                      onClick={() => {
                        const created = addSynthesizedProductToLibrary({
                          experimentId: exp.id,
                          sampleId: smp.id
                        });
                        setFeedback({
                          error: false,
                          message: `Đã đưa sản phẩm tự tổng hợp "${created.name}" (Mẫu ${smp.sampleCode}) vào thư viện để dùng cho bước tổng hợp tiếp theo.`
                        });
                      }}
                      className="bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-300 px-2.5 py-1.5 rounded-xl font-bold min-h-[36px] cursor-pointer"
                    >
                      + Sản phẩm tự tổng hợp: {smp.sampleCode} ({exp.targetMolecule?.name || exp.code})
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* Search & List */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo tên chất, viết tắt, CAS, công thức phân tử, mã mẫu tự tổng hợp..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-3 py-2.5 text-xs sm:text-sm min-h-[44px]"
              />
            </div>

            {searchRes.isAmbiguousExactName && (
              <div role="status" className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl p-3 text-xs font-semibold">
                Có nhiều chất trùng tên/bí danh — hãy đối chiếu kỹ MW, công thức, dạng muối/hydrat và nguồn lô trước khi chọn.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {searchRes.matches.map((item) => (
                <article
                  key={item.id}
                  className="border border-slate-200 rounded-2xl p-3.5 bg-white flex flex-col justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <strong className="text-sm font-extrabold text-slate-900">{item.name}</strong>
                        {item.saltHydrateForm && (
                          <span className="ml-1.5 text-[11px] font-bold bg-amber-50 text-amber-950 border border-amber-200 px-2 py-0.5 rounded">
                            {item.saltHydrateForm}
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-bold text-teal-900 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                        MW: {item.mw ? formatDecimal(item.mw) : '—'}
                      </span>
                    </div>
                    <div className="text-slate-600 mt-1 space-x-2">
                      {item.formula && <span className="font-mono">CTPT: {item.formula}</span>}
                      {item.cas && <span className="font-mono">· CAS: {item.cas}</span>}
                      {item.aliases?.length > 0 && <span>· Bí danh: {item.aliases.join(', ')}</span>}
                    </div>
                    {item.synthesizedFrom && (
                      <div className="mt-1.5 text-[11px] font-bold text-indigo-950 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg">
                        Tự tổng hợp từ mẻ {item.synthesizedFrom.experimentCode}
                        {item.synthesizedFrom.sampleCode ? ` · Mẫu ${item.synthesizedFrom.sampleCode}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      className="text-xs font-bold text-teal-800 hover:underline px-2 py-1 min-h-[36px] cursor-pointer"
                    >
                      Sửa
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteChemicalFromLibrary(item.id)}
                      className="text-xs font-bold text-rose-700 hover:underline px-2 py-1 min-h-[36px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>

          {/* Merge Duplicate Chemicals with Preview */}
          {chemicalLibrary.length >= 2 && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
              <h4 className="font-extrabold text-slate-900 flex items-center gap-1.5">
                <GitMerge className="w-4 h-4 text-indigo-700" />
                <span>Hợp nhất hai mục hóa chất trùng lặp (có xem trước)</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={mergePrimaryId}
                  onChange={(e) => setMergePrimaryId(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                >
                  <option value="">Chọn mục chính cần giữ...</option>
                  {chemicalLibrary.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (MW: {c.mw || '—'})
                    </option>
                  ))}
                </select>
                <select
                  value={mergeSecondaryId}
                  onChange={(e) => setMergeSecondaryId(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                >
                  <option value="">Chọn mục phụ sẽ gộp vào...</option>
                  {chemicalLibrary.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (MW: {c.mw || '—'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!mergePreview}
                  onClick={() => {
                    const merged = mergeChemicalsInLibrary(mergePrimaryId, mergeSecondaryId);
                    setMergePrimaryId('');
                    setMergeSecondaryId('');
                    setFeedback({ error: false, message: `Đã hợp nhất thành "${merged.name}".` });
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-bold rounded-xl px-4 py-2 min-h-[42px] cursor-pointer"
                >
                  Xác nhận hợp nhất
                </button>
              </div>
              {mergePreview && (
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <strong>Xem trước sau hợp nhất:</strong> {mergePreview.merged.name} · Bí danh:{' '}
                  {mergePreview.merged.aliases.join(', ') || '—'} · Tổng số lô: {mergePreview.merged.lots.length}
                  {mergePreview.conflicts.length > 0 && (
                    <p className="text-amber-800 font-semibold mt-1">{mergePreview.conflicts.join(' · ')}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * P1 #13 — Batch Reagent Preparation Calculator Modal (for selected runs or series)
 */
export function BatchReagentPrepModal({ targetExperiments = [], isOpen, onClose }) {
  const [massUnit, setMassUnit] = useState('mg');
  const [overagePercent, setOveragePercent] = useState('');

  useDialogKeys({ active: Boolean(isOpen), onClose });

  const summary = useMemo(
    () =>
      aggregateBatchReagentPreparation(targetExperiments, {
        displayMassUnit: massUnit,
        overagePercent
      }),
    [targetExperiments, massUnit, overagePercent]
  );

  if (!isOpen) return null;

  const handleExportCsv = () => {
    const lines = [
      ['Hóa chất', 'CTPT', 'MW', 'Độ sạch (%)', 'Tổng dự kiến', 'Phần tăng dự phòng', 'Tổng kèm dự phòng', 'Tổng thực cân', 'Đơn vị'].join(',')
    ];
    for (const item of summary.items) {
      lines.push(
        [
          `"${item.name.replace(/"/g, '""')}"`,
          `"${item.formula}"`,
          item.mw ? `"${formatDecimal(item.mw)}"` : '',
          `"${item.purity}"`,
          item.plannedTotal > 0 ? `"${formatDecimal(item.plannedTotal)}"` : '',
          item.overageExtra != null && item.overageExtra > 0 ? `"${formatDecimal(item.overageExtra)}"` : '',
          item.totalWithOverage != null && item.totalWithOverage > 0 ? `"${formatDecimal(item.totalWithOverage)}"` : '',
          item.actualTotal > 0 ? `"${formatDecimal(item.actualTotal)}"` : '',
          item.unit
        ].join(',')
      );
    }
    downloadBlob(
      new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
      `Bang_Chuan_Bi_Hoa_Chat_${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-3 sm:p-5">
      <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Tổng hợp lượng hóa chất cần chuẩn bị cho cả loạt"
        className="relative z-10 bg-white rounded-3xl max-w-4xl w-full max-h-[88dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold">
              Tổng Hợp Hóa Chất Cần Chuẩn Bị ({summary.runCount} phản ứng)
            </h2>
            <p className="text-xs text-slate-300">
              Tách rõ Dự kiến và Thực cân · Không cộng gộp g với mL khi thiếu tỷ trọng d
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl bg-slate-800 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="font-bold text-slate-700 flex items-center gap-2">
                <span>Đơn vị khối lượng:</span>
                <select
                  value={massUnit}
                  onChange={(e) => setMassUnit(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold min-h-[38px]"
                >
                  <option value="mg">mg</option>
                  <option value="g">g</option>
                </select>
              </label>
              <label className="font-bold text-slate-700 flex items-center gap-2">
                <span>Dự phòng hao hụt (% tùy chọn):</span>
                <DecimalInput
                  value={overagePercent}
                  onChange={(e) => setOveragePercent(e.target.value)}
                  placeholder="Để trống (VD: 10)"
                  className="w-36 bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-mono font-bold min-h-[38px]"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5 min-h-[40px] cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Xuất bảng chuẩn bị (CSV)</span>
            </button>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[620px]">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="p-3">Hóa chất</th>
                  <th className="p-3">Độ sạch / Nồng độ</th>
                  <th className="p-3 text-right">Tổng dự kiến</th>
                  {summary.overagePercent != null && (
                    <>
                      <th className="p-3 text-right">Phần dự phòng (+{formatDecimal(summary.overagePercent)}%)</th>
                      <th className="p-3 text-right">Tổng cần lấy</th>
                    </>
                  )}
                  <th className="p-3 text-right">Tổng đã thực cân/đong</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {summary.items.map((item) => (
                  <tr key={item.key}>
                    <td className="p-3">
                      <strong className="text-slate-900">{item.name}</strong>
                      {item.mw && <span className="ml-1.5 font-mono text-slate-500">(MW {formatDecimal(item.mw)})</span>}
                    </td>
                    <td className="p-3 font-mono text-slate-700">
                      {item.concLabel || `${item.purity}%`}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums font-bold text-teal-900">
                      {item.plannedTotal > 0 ? `${formatDecimal(item.plannedTotal)} ${item.unit}` : '—'}
                    </td>
                    {summary.overagePercent != null && (
                      <>
                        <td className="p-3 text-right font-mono tabular-nums text-amber-900">
                          {item.overageExtra > 0 ? `+${formatDecimal(item.overageExtra)} ${item.unit}` : '—'}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums font-extrabold text-indigo-950">
                          {item.totalWithOverage > 0 ? `${formatDecimal(item.totalWithOverage)} ${item.unit}` : '—'}
                        </td>
                      </>
                    )}
                    <td className="p-3 text-right font-mono tabular-nums font-semibold text-slate-800">
                      {item.actualTotal > 0 ? `${formatDecimal(item.actualTotal)} ${item.unit}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * P1 #14 — Scale-Up / Scale-Down Planned Experiment Modal
 */
export function ScaleExperimentModal({ onCreated }) {
  const {
    experiments,
    scaleModalSourceId,
    closeScaleModal,
    createScaledExperiment
  } = useExperiment();

  const sourceExp = useMemo(
    () => experiments.find((e) => e.id === scaleModalSourceId) || null,
    [experiments, scaleModalSourceId]
  );

  const [sourceScale, setSourceScale] = useState('');
  const [targetScale, setTargetScale] = useState('');
  const [scaleUnit, setScaleUnit] = useState('mg');
  const [keepConcentration, setKeepConcentration] = useState(true);
  const [newCode, setNewCode] = useState('');
  const [addToToday, setAddToToday] = useState(true);
  const [confirmedEquipment, setConfirmedEquipment] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    if (!sourceExp) return;
    const lim = (sourceExp.stoichiometry || []).find((r) => r.isLimiting) || sourceExp.stoichiometry?.[0];
    const unit = sourceExp.units?.mass || 'g';
    setScaleUnit(unit);
    setSourceScale(String(lim?.plannedMass || lim?.actualMass || ''));
    setTargetScale('');
    setNewCode(`${sourceExp.code || 'SYN'}-SCALE`);
    setKeepConcentration(true);
    setConfirmedEquipment(false);
    setError('');
  }, [sourceExp?.id]);

  useDialogKeys({
    active: Boolean(sourceExp),
    onClose: closeScaleModal,
    busy
  });

  const livePreview = useMemo(() => {
    if (!sourceExp || !sourceScale.trim() || !targetScale.trim()) return null;
    try {
      return buildScaledExperimentDraft(sourceExp, {
        sourceScale,
        targetScale,
        scaleUnit,
        keepConcentration,
        newCode
      });
    } catch {
      return null;
    }
  }, [sourceExp, sourceScale, targetScale, scaleUnit, keepConcentration, newCode]);

  if (!sourceExp) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!confirmedEquipment) {
      setError('Vui lòng tích xác nhận đã kiểm tra dung tích bình cầu & thiết bị trước khi tạo bản kế hoạch đổi quy mô.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await createScaledExperiment(sourceExp.id, {
        sourceScale,
        targetScale,
        scaleUnit,
        keepConcentration,
        newCode,
        addToToday
      });
      closeScaleModal();
      onCreated?.(res.savedExperiment);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs" onClick={closeScaleModal} />
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label="Scale up và Scale down quy mô phản ứng"
        className="relative z-10 bg-white rounded-3xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-teal-100 text-teal-900 rounded-xl">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-base text-slate-900">
                Đổi quy mô phản ứng (Scale-up / Scale-down) · {sourceExp.code}
              </h2>
              <p className="text-xs text-slate-500">
                Tạo bản kế hoạch mới độc lập · Không sửa mẻ gốc, không tự nhân nhiệt độ, thời gian hay rpm
              </p>
            </div>
          </div>
          <button type="button" onClick={closeScaleModal} className="p-2 text-slate-500 min-h-[44px] min-w-[44px] cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <label className="font-bold text-slate-700">
            Mã mẻ kế hoạch mới
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[44px]"
            />
          </label>
          <label className="font-bold text-slate-700">
            Quy mô nguồn (chất giới hạn)
            <DecimalInput
              value={sourceScale}
              onChange={(e) => setSourceScale(e.target.value)}
              placeholder="VD: 100"
              className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[44px]"
            />
          </label>
          <label className="font-bold text-slate-700">
            Quy mô đích mới
            <DecimalInput
              value={targetScale}
              onChange={(e) => setTargetScale(e.target.value)}
              placeholder="VD: 500"
              className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-mono font-bold min-h-[44px]"
            />
          </label>
          <label className="font-bold text-slate-700">
            Đơn vị quy mô
            <select
              value={scaleUnit}
              onChange={(e) => setScaleUnit(e.target.value)}
              className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold min-h-[44px]"
            >
              <option value="mg">mg</option>
              <option value="g">g</option>
              <option value="mmol">mmol</option>
              <option value="mol">mol</option>
            </select>
          </label>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={keepConcentration}
            onChange={(e) => setKeepConcentration(e.target.checked)}
            className="w-4 h-4 accent-teal-600"
          />
          <span>Giữ nguyên nồng độ phản ứng (tự động nhân thể tích dung môi dự kiến theo hệ số quy mô)</span>
        </label>

        {livePreview && (
          <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2.5 text-xs text-teal-950">
            <div className="font-extrabold">
              Hệ số quy mô: <span className="font-mono">{formatDecimal(livePreview.scaleFactor)}×</span>
            </div>
            <ul className="space-y-1 font-mono">
              {livePreview.experiment.stoichiometry.map((r) => (
                <li key={r.id}>
                  • <strong>{r.name || 'Hóa chất'}</strong>:{' '}
                  {r.plannedMass
                    ? `Dự kiến ${formatDecimal(r.plannedMass)} ${livePreview.experiment.units.mass}`
                    : r.plannedVolume
                    ? `Thể tích dự kiến ${formatDecimal(r.plannedVolume)} mL`
                    : 'Chưa đủ dữ kiện (để trống)'}
                </li>
              ))}
            </ul>
            {livePreview.missingDataWarnings.length > 0 && (
              <p className="text-amber-900 font-semibold">{livePreview.missingDataWarnings.join(' · ')}</p>
            )}
            <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl p-3 font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
              <span>{livePreview.equipmentReminder}</span>
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs font-bold text-amber-950 bg-amber-50 border border-amber-300 rounded-xl p-3 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmedEquipment}
            onChange={(e) => setConfirmedEquipment(e.target.checked)}
            className="w-4 h-4 accent-amber-700"
          />
          <span>Tôi đã kiểm tra dung tích bình cầu, khả năng khuấy & an toàn tỏa nhiệt cho quy mô mới</span>
        </label>

        {error && (
          <p role="alert" className="text-xs font-bold text-rose-800 bg-rose-50 border border-rose-300 rounded-xl p-3">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={addToToday}
              onChange={(e) => setAddToToday(e.target.checked)}
              className="w-4 h-4 accent-teal-600"
            />
            <span>Đưa mẻ kế hoạch mới vào Hôm nay</span>
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={closeScaleModal} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 min-h-[44px] cursor-pointer">
              Hủy
            </button>
            <button type="submit" disabled={busy || !livePreview} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white min-h-[44px] cursor-pointer">
              {busy ? 'Đang tạo...' : 'Tạo bản kế hoạch mới'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
