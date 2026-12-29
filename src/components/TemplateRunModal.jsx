import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Copy,
  Layers,
  BookmarkPlus,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  FlaskConical,
  Eye
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import {
  DEFAULT_TEMPLATE_SECTIONS,
  TEMPLATE_SECTION_OPTIONS,
  VARIABLE_AXES,
  buildTemplateConditionPreview,
  findNonDefaultPurityReagents
} from '../domain/protocolTemplates.js';

export function TemplateRunModal({ onRunsCreated }) {
  const {
    experiments,
    protocolTemplates,
    templateModalSource,
    closeTemplateBuilder,
    saveAsProtocolTemplate,
    deleteProtocolTemplate,
    createRunsFromTemplate
  } = useExperiment();

  const isOpen = Boolean(templateModalSource);

  const [sourceTab, setSourceTab] = useState('experiment'); // 'experiment' | 'library'
  const [selectedExpId, setSelectedExpId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  const [sections, setSections] = useState({ ...DEFAULT_TEMPLATE_SECTIONS });
  const [baseCode, setBaseCode] = useState('');
  const [baseTitle, setBaseTitle] = useState('');
  const [projectName, setProjectName] = useState('');
  const [seriesName, setSeriesName] = useState('');
  const [selectedSeriesId, setSelectedSeriesId] = useState('');
  const [conditionLabel, setConditionLabel] = useState('');

  // Single vs Parallel A/B/C batch screening
  const [variantMode, setVariantMode] = useState(false);
  const [variantAxis, setVariantAxis] = useState('solvent');
  const [variants, setVariants] = useState([
    { suffix: 'A', value: '' },
    { suffix: 'B', value: '' },
    { suffix: 'C', value: '' }
  ]);

  // Explicit label purity confirmation
  const [confirmLabelPurity, setConfirmLabelPurity] = useState(false);

  // Save to versioned template library inline feedback
  const [templateSaveName, setTemplateSaveName] = useState('');
  const [templateChangeNote, setTemplateChangeNote] = useState('');
  const [templateToast, setTemplateToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!templateModalSource) return;
    setError('');
    setTemplateToast('');
    setConfirmLabelPurity(false);
    setSections({ ...DEFAULT_TEMPLATE_SECTIONS });
    setVariantMode(false);

    if (templateModalSource.mode === 'experiment' && templateModalSource.experiment) {
      const exp = templateModalSource.experiment;
      setSourceTab('experiment');
      setSelectedExpId(exp.id);
      setBaseCode(`${exp.code || 'SYN'}-MỚI`);
      setBaseTitle(exp.title || 'Thí nghiệm mới');
      setProjectName(exp.projectName || '');
      setSeriesName(exp.seriesName || '');
      setSelectedSeriesId(exp.seriesId || '');
      setConditionLabel('');
      setTemplateSaveName(exp.title || 'Mẫu quy trình');
    } else if (protocolTemplates.length > 0) {
      const tpl = protocolTemplates[0];
      setSourceTab('library');
      setSelectedTemplateId(tpl.id);
      setBaseCode(`SYN-${Date.now().toString().slice(-3)}`);
      setBaseTitle(tpl.name || 'Thí nghiệm từ mẫu');
      setProjectName(tpl.snapshot?.projectName || '');
      setSeriesName('');
      setSelectedSeriesId('');
      setConditionLabel('');
    } else if (experiments.length > 0) {
      const first = experiments[0];
      setSourceTab('experiment');
      setSelectedExpId(first.id);
      setBaseCode(`${first.code || 'SYN'}-MỚI`);
      setBaseTitle(first.title || 'Thí nghiệm mới');
      setProjectName(first.projectName || '');
      setSeriesName(first.seriesName || '');
      setSelectedSeriesId(first.seriesId || '');
      setTemplateSaveName(first.title || 'Mẫu quy trình');
    }
  }, [templateModalSource]);

  useDialogKeys({
    active: isOpen,
    onClose: closeTemplateBuilder,
    busy
  });

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  const activeTemplateObj = useMemo(
    () => protocolTemplates.find((t) => t.id === selectedTemplateId) || null,
    [protocolTemplates, selectedTemplateId]
  );

  const activeSourceExp = useMemo(() => {
    if (sourceTab === 'library') {
      return activeTemplateObj?.snapshot || null;
    }
    return (
      (templateModalSource?.experiment?.id === selectedExpId
        ? templateModalSource.experiment
        : null) ||
      experiments.find((e) => e.id === selectedExpId) ||
      null
    );
  }, [sourceTab, activeTemplateObj, selectedExpId, experiments, templateModalSource]);

  const nonDefaultPurities = useMemo(
    () => findNonDefaultPurityReagents(activeSourceExp),
    [activeSourceExp]
  );

  const preview = useMemo(
    () => buildTemplateConditionPreview(activeSourceExp, sections),
    [activeSourceExp, sections]
  );

  const existingSeriesList = useMemo(() => {
    const map = new Map();
    for (const exp of experiments) {
      if (exp.seriesId && exp.seriesName && !map.has(exp.seriesId)) {
        map.set(exp.seriesId, {
          seriesId: exp.seriesId,
          seriesName: exp.seriesName,
          projectName: exp.projectName || ''
        });
      }
    }
    return [...map.values()];
  }, [experiments]);

  const existingProjects = useMemo(() => {
    return [...new Set(experiments.map((e) => e.projectName).filter(Boolean))];
  }, [experiments]);

  if (!isOpen) return null;

  const handleToggleSection = (key) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveVersionedTemplate = () => {
    if (!selectedExpId) return;
    try {
      const saved = saveAsProtocolTemplate({
        experimentId: selectedExpId,
        name: templateSaveName.trim() || baseTitle || 'Mẫu quy trình',
        changeNote: templateChangeNote.trim()
      });
      setTemplateToast(`Đã lưu "${saved.name}" (Phiên bản v${saved.version}) vào thư viện mẫu!`);
      setTemplateChangeNote('');
      setSelectedTemplateId(saved.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAddVariantRow = () => {
    if (variants.length >= 6) return;
    const nextSuffix = String.fromCharCode(65 + variants.length);
    setVariants([...variants, { suffix: nextSuffix, value: '' }]);
  };

  const handleRemoveVariantRow = (idx) => {
    if (variants.length <= 2) return;
    const next = variants
      .filter((_, i) => i !== idx)
      .map((item, i) => ({ ...item, suffix: String.fromCharCode(65 + i) }));
    setVariants(next);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!activeSourceExp) {
      setError('Vui lòng chọn phản ứng gốc hoặc mẫu quy trình trước khi tạo.');
      return;
    }
    if (!baseTitle.trim()) {
      setError('Vui lòng nhập tên phản ứng / loạt phản ứng.');
      return;
    }
    const validVariants = variants.filter((v) => String(v.value || '').trim());
    if (variantMode && validVariants.length < 2) {
      setError('Chế độ so sánh A/B/C cần nhập giá trị biến khảo sát cho ít nhất 2 mẻ (A và B).');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const confirmedMap = {};
      if (confirmLabelPurity) {
        for (const item of nonDefaultPurities) {
          confirmedMap[item.id] = item.labelPurity;
        }
      }

      const createdRuns = await createRunsFromTemplate({
        source: activeSourceExp,
        templateMeta:
          sourceTab === 'library' && activeTemplateObj
            ? {
                id: activeTemplateObj.id,
                familyId: activeTemplateObj.familyId,
                name: activeTemplateObj.name,
                version: activeTemplateObj.version
              }
            : null,
        sections,
        baseCode: baseCode.trim() || 'SYN',
        baseTitle: baseTitle.trim(),
        projectName: projectName.trim(),
        seriesId: selectedSeriesId || '',
        seriesName: seriesName.trim(),
        conditionLabel: conditionLabel.trim(),
        variantMode,
        variantAxis,
        variants: validVariants,
        applyConfirmedLabelPurity: confirmLabelPurity,
        confirmedPuritiesById: confirmedMap
      });

      closeTemplateBuilder();
      onRunsCreated?.(createdRuns);
    } catch (err) {
      setError(err.message || 'Không thể tạo phản ứng từ mẫu.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] modal-safe-top pb-safe flex flex-col sm:items-center sm:justify-center sm:p-4">
      <div
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
        onClick={() => !busy && closeTemplateBuilder()}
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-run-modal-title"
        className="relative z-10 bg-white w-full flex-1 sm:flex-initial sm:max-h-[92dvh] sm:max-w-3xl rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-4 py-3.5 sm:px-6 sm:py-4 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-teal-600 rounded-2xl shadow-sm flex-shrink-0">
              <Copy className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 id="template-run-modal-title" className="text-base sm:text-lg font-extrabold text-white truncate">
                Tạo Lần Chạy Mới Từ Mẫu & Loạt Phản Ứng (A/B/C)
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Tách riêng điều kiện dự kiến và số liệu cân thực tế — không lo lẫn số cân cũ
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeTemplateBuilder}
            disabled={busy}
            className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer flex-shrink-0"
            aria-label="Đóng hộp thoại tạo từ mẫu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {error && (
            <div role="alert" className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl p-3.5 text-xs sm:text-sm font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {templateToast && (
            <div role="status" className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl p-3 text-xs sm:text-sm font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 flex-shrink-0" />
              <span>{templateToast}</span>
            </div>
          )}

          {/* 1. Source Selector: Existing Experiment vs Versioned Protocol Library */}
          <div className="space-y-3">
            <div className="inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setSourceTab('experiment')}
                className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold min-h-[44px] cursor-pointer transition-colors ${
                  sourceTab === 'experiment'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                Từ phản ứng đã có ({experiments.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceTab('library')}
                className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold min-h-[44px] cursor-pointer transition-colors ${
                  sourceTab === 'library'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                Thư viện mẫu có phiên bản ({protocolTemplates.length})
              </button>
            </div>

            {sourceTab === 'experiment' ? (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1.5">
                    Chọn phản ứng làm khuôn:
                  </label>
                  <select
                    value={selectedExpId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedExpId(nextId);
                      const found = experiments.find((item) => item.id === nextId);
                      if (found) {
                        setBaseCode(`${found.code || 'SYN'}-MỚI`);
                        setBaseTitle(found.title || '');
                        setProjectName(found.projectName || '');
                        setSeriesName(found.seriesName || '');
                        setSelectedSeriesId(found.seriesId || '');
                        setTemplateSaveName(found.title || '');
                      }
                    }}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 min-h-[44px]"
                  >
                    {experiments.map((exp) => (
                      <option key={exp.id} value={exp.id}>
                        [{exp.code}] {exp.title} ({exp.date})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Save current source as a versioned template (v1, v2...) */}
                {selectedExpId && (
                  <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <BookmarkPlus className="w-4 h-4 text-teal-700" />
                      <span>Lưu phản ứng này thành Mẫu quy trình có phiên bản (v1, v2…):</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={templateSaveName}
                        onChange={(e) => setTemplateSaveName(e.target.value)}
                        placeholder="Tên mẫu quy trình (trùng tên sẽ tự nâng lên v2, v3...)"
                        className="sm:col-span-5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium min-h-[44px]"
                      />
                      <input
                        type="text"
                        value={templateChangeNote}
                        onChange={(e) => setTemplateChangeNote(e.target.value)}
                        placeholder="Ghi chú phiên bản (VD: Tối ưu tỉ lệ K2CO3 1.5 Eq)"
                        className="sm:col-span-4 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveVersionedTemplate}
                        className="sm:col-span-3 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 rounded-xl px-3 py-2 text-xs font-bold min-h-[44px] cursor-pointer transition-colors"
                      >
                        + Lưu bản mẫu
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                {protocolTemplates.length === 0 ? (
                  <p className="text-xs text-slate-600 py-3 text-center">
                    Chưa có mẫu quy trình nào được lưu. Bạn có thể chuyển sang tab <strong>"Từ phản ứng đã có"</strong> rồi nhấn <strong>"+ Lưu bản mẫu"</strong> để tạo mẫu v1 đầu tiên.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {protocolTemplates.map((tpl) => {
                      const isSelected = tpl.id === selectedTemplateId;
                      return (
                        <div
                          key={tpl.id}
                          onClick={() => {
                            setSelectedTemplateId(tpl.id);
                            setBaseTitle(tpl.name);
                            if (tpl.snapshot?.projectName) setProjectName(tpl.snapshot.projectName);
                          }}
                          className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                            isSelected
                              ? 'bg-teal-50 border-teal-400 text-teal-950'
                              : 'bg-white border-slate-200 hover:border-slate-300 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono tabular-nums text-[11px] font-extrabold bg-teal-700 text-white px-2 py-0.5 rounded-md">
                                v{tpl.version}
                              </span>
                              <span className="font-bold text-xs sm:text-sm truncate">
                                {tpl.name}
                              </span>
                              {tpl.sourceCode && (
                                <span className="text-[11px] font-mono text-teal-800">
                                  (từ {tpl.sourceCode})
                                </span>
                              )}
                            </div>
                            {tpl.changeNote && (
                              <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                                Ghi chú: {tpl.changeNote}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteProtocolTemplate(tpl.id);
                            }}
                            className="p-2 text-slate-400 hover:text-rose-700 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                            title="Xóa phiên bản mẫu này"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Run Mode (Single vs A/B/C Series) & Project/Series Grouping */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-700" />
                <span>Chế độ tạo & Gom nhóm Dự án / Loạt phản ứng</span>
              </span>

              <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setVariantMode(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold min-h-[38px] cursor-pointer transition-colors ${
                    !variantMode ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  1 lần chạy đơn
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVariantMode(true);
                    if (!seriesName.trim()) setSeriesName(baseTitle || 'Loạt khảo sát điều kiện');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold min-h-[38px] cursor-pointer transition-colors ${
                    variantMode ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Loạt A / B / C (So sánh 1 biến)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-4">
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  {variantMode ? 'Mã gốc loạt (tự gắn -A, -B...):' : 'Mã phản ứng mới:'}
                </label>
                <input
                  type="text"
                  value={baseCode}
                  onChange={(e) => setBaseCode(e.target.value)}
                  placeholder="VD: SYN-12"
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-mono tabular-nums font-bold text-teal-900 uppercase min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-8">
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Tên mục tiêu / phản ứng:
                </label>
                <input
                  type="text"
                  value={baseTitle}
                  onChange={(e) => setBaseTitle(e.target.value)}
                  placeholder="VD: Tổng hợp dẫn chất Coumarin..."
                  required
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold text-slate-900 min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-5">
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Dự án (Project):
                </label>
                <input
                  type="text"
                  list="medchem-existing-projects"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="VD: Đề tài Kháng viêm Coumarin"
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                />
                <datalist id="medchem-existing-projects">
                  {existingProjects.map((proj) => (
                    <option key={proj} value={proj} />
                  ))}
                </datalist>
              </div>

              <div className="sm:col-span-7">
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Loạt phản ứng cùng mục tiêu (Series):
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={seriesName}
                    onChange={(e) => {
                      setSeriesName(e.target.value);
                      const matched = existingSeriesList.find(
                        (s) => s.seriesName.toLowerCase() === e.target.value.trim().toLowerCase()
                      );
                      setSelectedSeriesId(matched ? matched.seriesId : '');
                    }}
                    placeholder="VD: Tối ưu bước đóng vòng bước 2"
                    className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                  />
                  {existingSeriesList.length > 0 && (
                    <select
                      value={selectedSeriesId}
                      onChange={(e) => {
                        const sid = e.target.value;
                        setSelectedSeriesId(sid);
                        const found = existingSeriesList.find((s) => s.seriesId === sid);
                        if (found) {
                          setSeriesName(found.seriesName);
                          if (found.projectName && !projectName) setProjectName(found.projectName);
                        }
                      }}
                      className="w-36 bg-white border border-slate-300 rounded-xl px-2 py-2 text-xs min-h-[44px]"
                      title="Gắn vào loạt đã có"
                    >
                      <option value="">Loạt mới</option>
                      {existingSeriesList.map((s) => (
                        <option key={s.seriesId} value={s.seriesId}>
                          {s.seriesName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </div>

            {!variantMode ? (
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Ghi chú điều kiện riêng của lần chạy này (tùy chọn):
                </label>
                <input
                  type="text"
                  value={conditionLabel}
                  onChange={(e) => setConditionLabel(e.target.value)}
                  placeholder="VD: Lặp lại quy mô 5 mmol, đổi sang THF khan..."
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                />
              </div>
            ) : (
              <div className="bg-white border border-teal-200 rounded-2xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-teal-950">
                    Biến thay đổi giữa các mẻ A / B / C:
                  </label>
                  <select
                    value={variantAxis}
                    onChange={(e) => setVariantAxis(e.target.value)}
                    className="bg-teal-50 border border-teal-300 text-teal-950 font-bold rounded-xl px-3 py-1.5 text-xs min-h-[40px]"
                  >
                    {VARIABLE_AXES.map((ax) => (
                      <option key={ax.id} value={ax.id}>
                        {ax.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  {variants.map((v, idx) => {
                    const axisMeta = VARIABLE_AXES.find((a) => a.id === variantAxis);
                    const previewCode = `${(baseCode || 'SYN').trim().replace(/[-_]+$/, '')}-${v.suffix}`;
                    return (
                      <div key={v.suffix} className="flex items-center gap-2">
                        <span className="w-24 font-mono tabular-nums text-xs font-extrabold bg-teal-50 text-teal-900 border border-teal-200 px-2.5 py-2.5 rounded-xl text-center flex-shrink-0">
                          {previewCode}
                        </span>
                        <input
                          type="text"
                          value={v.value}
                          onChange={(e) => {
                            const val = e.target.value;
                            setVariants((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, value: val } : item))
                            );
                          }}
                          placeholder={`Mẻ ${v.suffix}: ${axisMeta?.placeholder || 'Nhập giá trị...'}`}
                          className="flex-1 bg-slate-50 focus:bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium min-h-[44px]"
                        />
                        {variants.length > 2 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveVariantRow(idx)}
                            className="p-2 text-slate-400 hover:text-rose-700 rounded-xl min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                            title="Bớt mẻ này"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {variants.length < 6 && (
                  <button
                    type="button"
                    onClick={handleAddVariantRow}
                    className="text-xs font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-3 py-2 rounded-xl inline-flex items-center gap-1.5 min-h-[40px] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm mẻ {String.fromCharCode(65 + variants.length)}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 3. Selectable Copy Sections & Purity Safeguard */}
          <div className="space-y-3">
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              Chọn phần mang sang lần chạy mới:
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {TEMPLATE_SECTION_OPTIONS.map((opt) => {
                const checked = Boolean(sections[opt.key]);
                return (
                  <label
                    key={opt.key}
                    className={`p-3 rounded-2xl border cursor-pointer flex items-start gap-2.5 transition-colors min-h-[56px] ${
                      checked
                        ? 'bg-teal-50/70 border-teal-300 text-teal-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleSection(opt.key)}
                      className="w-5 h-5 mt-0.5 accent-teal-700 cursor-pointer flex-shrink-0"
                    />
                    <div className="text-xs space-y-0.5">
                      <span className="font-bold block">{opt.label}</span>
                      <span className={checked ? 'text-teal-800 block text-[11px]' : 'text-slate-500 block text-[11px]'}>
                        {opt.description}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* Label Purity Explicit Confirmation */}
            {sections.stoichiometry && nonDefaultPurities.length > 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 space-y-2 text-amber-950">
                <div className="text-xs font-bold flex items-center gap-1.5">
                  <FlaskConical className="w-4 h-4 text-amber-700 flex-shrink-0" />
                  <span>Xác nhận độ tinh khiết theo nhãn hóa chất:</span>
                </div>
                <p className="text-xs text-amber-900">
                  Theo quy tắc an toàn, độ sạch mặc định của mẻ mới là <strong>100%</strong>. Mẫu nguồn có ghi độ sạch khác 100% cho:{' '}
                  <strong>
                    {nonDefaultPurities.map((p) => `${p.name} (${p.labelPurity}%)`).join(', ')}
                  </strong>.
                </p>
                <label className="flex items-center gap-2.5 text-xs font-bold cursor-pointer min-h-[44px] bg-white/80 px-3 py-2 rounded-xl border border-amber-300">
                  <input
                    type="checkbox"
                    checked={confirmLabelPurity}
                    onChange={(e) => setConfirmLabelPurity(e.target.checked)}
                    className="w-5 h-5 accent-amber-700 cursor-pointer flex-shrink-0"
                  />
                  <span>Tôi xác nhận dùng đúng lô và áp dụng các giá trị độ tinh khiết theo nhãn trên</span>
                </label>
              </div>
            )}
          </div>

          {/* 4. Condition Preview Box */}
          {activeSourceExp && (
            <div className="bg-slate-900 text-slate-100 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="font-bold text-teal-300 flex items-center gap-1.5">
                <Eye className="w-4 h-4" />
                <span>Xem trước điều kiện mang sang (m thực, V thực, d & ghi chú sẽ để trống):</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] sm:text-xs">
                <div className="bg-slate-800/90 p-2.5 rounded-xl border border-slate-700">
                  <span className="text-slate-400 block">Mục tiêu & Đơn vị:</span>
                  <strong className="text-white">{preview.targetSummary}</strong>
                </div>
                <div className="bg-slate-800/90 p-2.5 rounded-xl border border-slate-700">
                  <span className="text-slate-400 block">Điều kiện nhiệt & khuấy:</span>
                  <strong className="text-white">{preview.conditionsSummary}</strong>
                </div>
                <div className="bg-slate-800/90 p-2.5 rounded-xl border border-slate-700 sm:col-span-2">
                  <span className="text-slate-400 block">Hóa chất & Tỷ lệ dự kiến:</span>
                  <strong className="text-emerald-300">
                    {preview.reactantsSummary.length > 0
                      ? preview.reactantsSummary.join(' · ')
                      : 'Không sao chép bảng hóa chất'}
                  </strong>
                  {preview.solventSummary.length > 0 && (
                    <span className="block text-slate-300 mt-0.5">
                      Môi trường / Dung môi: {preview.solventSummary.join(', ')}
                    </span>
                  )}
                </div>
                <div className="bg-slate-800/90 p-2.5 rounded-xl border border-slate-700 sm:col-span-2">
                  <span className="text-slate-400 block">Dụng cụ, Xử lý thô & Cột:</span>
                  <span className="text-slate-200">
                    {preview.equipmentCount} dụng cụ · {preview.workupColumnSummary}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={closeTemplateBuilder}
              disabled={busy}
              className="px-4 py-2.5 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold min-h-[46px] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={busy || !activeSourceExp}
              className="px-6 py-2.5 rounded-2xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold shadow-md min-h-[46px] cursor-pointer flex items-center gap-2"
            >
              <Copy className="w-4 h-4" />
              <span>
                {busy
                  ? 'Đang khởi tạo…'
                  : variantMode
                  ? `Tạo loạt ${variants.filter((v) => v.value.trim()).length || ''} phản ứng (${variants
                      .filter((v) => v.value.trim())
                      .map((v) => v.suffix)
                      .join('/')})`
                  : 'Tạo phản ứng từ mẫu'}
              </span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
