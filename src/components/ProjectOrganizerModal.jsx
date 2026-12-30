import React, { useState, useEffect, useMemo } from 'react';
import {
  FolderKanban,
  X,
  AlertTriangle,
  RotateCcw,
  Columns3,
  CheckCircle2
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useAuth } from '../context/AuthContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import {
  extractProjectHierarchyCatalog,
  previewGroupingOperation
} from '../domain/projectGrouping.js';

export function ProjectOrganizerModal({ onTemporaryCompare, onGrouped }) {
  const {
    experiments,
    organizerModalConfig,
    closeProjectOrganizerModal,
    commitGroupingOperation,
    undoGroupingOperation,
    groupingUndoHistory
  } = useExperiment();
  const { currentUser } = useAuth();

  const isOpen = Boolean(organizerModalConfig);

  const [selectedIds, setSelectedIds] = useState([]);
  const [mode, setMode] = useState('assign'); // 'assign' | 'split_series' | 'merge_series' | 'remove_from_series' | 'remove_from_group'
  const [topicName, setTopicName] = useState('');
  const [projectChoice, setProjectChoice] = useState('__new__');
  const [newProjectName, setNewProjectName] = useState('');
  const [seriesChoice, setSeriesChoice] = useState('__new__');
  const [newSeriesName, setNewSeriesName] = useState('');
  const [sourceSeriesToMerge, setSourceSeriesToMerge] = useState([]);
  const [conditionLabelsById, setConditionLabelsById] = useState({});
  const [operationId, setOperationId] = useState('');
  const [confirmEmptySourceProjects, setConfirmEmptySourceProjects] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resultFeedback, setResultFeedback] = useState(null);

  const catalog = useMemo(() => extractProjectHierarchyCatalog(experiments), [experiments]);

  useEffect(() => {
    if (!organizerModalConfig) return;
    const initialIds = Array.isArray(organizerModalConfig.selectedIds)
      ? organizerModalConfig.selectedIds
      : [];
    setSelectedIds(initialIds);
    setMode(organizerModalConfig.mode || 'assign');
    setTopicName('');
    setProjectChoice('__keep__');
    setNewProjectName('');
    setSeriesChoice('__new__');
    setNewSeriesName('');
    setSourceSeriesToMerge([]);
    setConditionLabelsById({});
    setConfirmEmptySourceProjects(false);
    setOperationId(`grp-op-${crypto.randomUUID()}`);
    setResultFeedback(null);
  }, [organizerModalConfig]);

  useDialogKeys({
    active: isOpen,
    onClose: closeProjectOrganizerModal,
    busy
  });

  const destination = useMemo(() => {
    const resolvedProject =
      projectChoice !== '__new__' && projectChoice !== '__keep__'
        ? catalog.projects.find((p) => p.projectId === projectChoice) ||
          catalog.legacyProjects.find((lp) => lp.legacyKey === projectChoice)
        : null;

    const resolvedSeries =
      seriesChoice !== '__new__' && seriesChoice !== '__keep__'
        ? catalog.series.find((s) => s.seriesId === seriesChoice)
        : null;

    return {
      topicName: topicName.trim(),
      updateProject: projectChoice !== '__keep__',
      projectId: resolvedProject?.projectId || '',
      projectName: resolvedProject ? resolvedProject.projectName : newProjectName.trim(),
      updateSeries: seriesChoice !== '__keep__',
      seriesId: resolvedSeries?.seriesId || (seriesChoice === '__new__' && newSeriesName.trim() ? 'SER-' + operationId : ''),
      seriesName: resolvedSeries ? resolvedSeries.seriesName : newSeriesName.trim()
    };
  }, [topicName, projectChoice, newProjectName, seriesChoice, newSeriesName, catalog, operationId]);

  const preview = useMemo(
    () =>
      previewGroupingOperation({
        experiments,
        selectedIds,
        sourceSeriesIds: sourceSeriesToMerge,
        currentUid: currentUser?.uid || '',
        mode,
        destination,
        conditionLabelsById,
        operationId
      }),
    [experiments, selectedIds, sourceSeriesToMerge, currentUser?.uid, mode, destination, conditionLabelsById, operationId]
  );

  if (!isOpen) return null;

  const toggleLegacyProjectGroup = (expIds = []) => {
    const allIn = expIds.every((id) => selectedIds.includes(id));
    if (allIn) {
      setSelectedIds((prev) => prev.filter((id) => !expIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...expIds])]);
    }
  };

  const handleCommit = async () => {
    if (!preview.canCommit) return;
    if (mode === 'assign' && seriesChoice === '__new__' && !newSeriesName.trim() &&
        !destination.projectName && !destination.topicName) {
      setResultFeedback({error:true,message:'Nhập tên loạt khảo sát hoặc chọn loạt đã có.'});
      return;
    }
    if (preview.emptiedSourceProjects.length > 0 && !confirmEmptySourceProjects) {
      setResultFeedback({
        error: true,
        message: `Thao tác này làm trống dự án nguồn (${preview.emptiedSourceProjects.join(', ')}). Hãy tích ô xác nhận bên dưới trước khi lưu.`
      });
      return;
    }
    setBusy(true);
    setResultFeedback(null);
    try {
      const report = await commitGroupingOperation(preview);
      if (!report.failed.length && !report.conflicts.length && !report.pending.length &&
          report.saved.length && !mode.startsWith('remove_')) {
        closeProjectOrganizerModal();
        onGrouped(preview.rows.map(row => row.id));
        return;
      }
      setResultFeedback({
        error: report.failed.length > 0 || report.conflicts.length > 0,
        message: [
          report.saved.length > 0 ? `Đã gom ${report.saved.length} mẻ (${report.saved.join(', ')})` : '',
          report.pending.length > 0 ? `Chờ đồng bộ ${report.pending.length} mẻ` : '',
          report.conflicts.length > 0 ? `Xung đột ${report.conflicts.length} mẻ` : '',
          report.failed.length > 0 ? `Lỗi ${report.failed.length} mẻ` : ''
        ]
          .filter(Boolean)
          .join(' · ') || 'Không có thay đổi phân nhóm mới.'
      });
    } catch (err) {
      setResultFeedback({ error: true, message: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleUndoLatest = async () => {
    setBusy(true);
    setResultFeedback(null);
    try {
      const res = await undoGroupingOperation();
      setResultFeedback({
        error: res.failed.length > 0,
        message: `Đã hoàn tác phân nhóm cho ${res.restored.length} phản ứng (${res.restored.join(', ')}).${
          res.skippedConflicts.length > 0 ? ` Bỏ qua ${res.skippedConflicts.length} mục đã đổi nhóm mới.` : ''
        }`
      });
    } catch (err) {
      setResultFeedback({ error: true, message: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[125] modal-safe-top pb-safe flex items-center justify-center p-3 sm:p-5">
      <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs" onClick={closeProjectOrganizerModal} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Gom và tổ chức lại dự án & loạt khảo sát"
        className="relative z-10 bg-white rounded-3xl max-w-5xl w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-600 rounded-xl">
              <FolderKanban className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold">
                Gom Dự Án Cũ & Tổ Chức Loạt Khảo Sát
              </h2>
              <p className="text-xs text-slate-300">
                Đề tài → Dự án / Chất mục tiêu → Loạt khảo sát → Phản ứng · Không đổi ID, mã mẻ, mẫu, ảnh hay số cân cũ
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {groupingUndoHistory.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={handleUndoLatest}
                className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 text-xs font-bold px-3 py-2 rounded-xl inline-flex items-center gap-1.5 min-h-[42px] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Hoàn tác gom gần nhất</span>
              </button>
            )}
            <button
              type="button"
              onClick={closeProjectOrganizerModal}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Step 1: Pick Legacy Projects or Individual Experiments */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                1. Chọn các dự án cũ hoặc phản ứng cần gom ({selectedIds.length} phản ứng đã chọn)
              </h3>
              {selectedIds.length >= 2 && onTemporaryCompare && (
                <button
                  type="button"
                  onClick={() => {
                    const ids = [...selectedIds];
                    closeProjectOrganizerModal();
                    onTemporaryCompare(ids);
                  }}
                  className="text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 min-h-[38px] cursor-pointer"
                >
                  <Columns3 className="w-3.5 h-3.5 text-indigo-700" />
                  <span>So sánh tạm thời (không chuyển nhóm)</span>
                </button>
              )}
            </div>

            {catalog.legacyProjects.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-600 block">
                  Nhóm dự án cũ chỉ có tên (chưa chuẩn hóa ID — bấm để chọn gom, không tự gộp tên gần giống):
                </span>
                <div className="flex flex-wrap gap-2">
                  {catalog.legacyProjects.map((lp) => {
                    const active = lp.experimentIds.every((id) => selectedIds.includes(id));
                    return (
                      <button
                        key={lp.legacyKey}
                        type="button"
                        onClick={() => toggleLegacyProjectGroup(lp.experimentIds)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border min-h-[38px] cursor-pointer ${
                          active
                            ? 'bg-teal-600 text-white border-teal-700'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        Dự án cũ: {lp.projectName} ({lp.experimentIds.length} mẻ)
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pt-1">
              {experiments
                .filter((e) => !e.inTrash)
                .map((exp) => {
                  const checked = selectedIds.includes(exp.id);
                  return (
                    <button
                      key={exp.id}
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) =>
                          prev.includes(exp.id) ? prev.filter((id) => id !== exp.id) : [...prev, exp.id]
                        )
                      }
                      className={`text-xs px-2.5 py-1.5 rounded-xl border font-mono font-bold min-h-[36px] cursor-pointer ${
                        checked
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {exp.code}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Step 2: Action Mode & Target Destination */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <label className="font-bold text-slate-700">
              Thao tác tổ chức
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold min-h-[44px]"
              >
                <option value="assign">Gom / Chuyển vào Dự án & Loạt</option>
                <option value="split_series">Tách các mẻ chọn sang Loạt mới</option>
                <option value="merge_series">Gộp nhiều Loạt có sẵn</option>
                <option value="remove_from_series">Gỡ khỏi Loạt khảo sát (giữ Dự án)</option>
                <option value="remove_from_group">Gỡ khỏi cả Dự án & Loạt</option>
              </select>
            </label>

            {mode === 'merge_series' && (
              <div className="md:col-span-3 bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-indigo-950">
                <span className="font-bold block mb-1.5">Chọn các loạt nguồn cần gộp lại:</span>
                <div className="flex flex-wrap gap-2">
                  {catalog.series.map((s) => {
                    const active = sourceSeriesToMerge.includes(s.seriesId);
                    return (
                      <button
                        key={s.seriesId}
                        type="button"
                        onClick={() =>
                          setSourceSeriesToMerge((prev) =>
                            prev.includes(s.seriesId)
                              ? prev.filter((id) => id !== s.seriesId)
                              : [...prev, s.seriesId]
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold min-h-[36px] cursor-pointer ${
                          active
                            ? 'bg-indigo-700 text-white border-indigo-800'
                            : 'bg-white text-indigo-950 border-indigo-300'
                        }`}
                      >
                        {s.seriesName} ({s.experimentIds.length})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mode !== 'remove_from_series' && mode !== 'remove_from_group' && (
              <>
                <label className="font-bold text-slate-700">
                  Đề tài nghiên cứu (tùy chọn)
                  <input
                    type="text"
                    value={topicName}
                    onChange={(e) => setTopicName(e.target.value)}
                    placeholder="VD: Đề tài dẫn xuất Coumarin"
                    className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[44px]"
                  />
                </label>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 block">
                    Dự án / Chất mục tiêu đích
                    <select
                      value={projectChoice}
                      onChange={(e) => setProjectChoice(e.target.value)}
                      className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[44px]"
                    >
                      <option value="__new__">+ Nhập tên Dự án mới / Chuẩn hóa</option>
                      <option value="__keep__">Giữ nguyên Dự án cũ của từng mẻ</option>
                      {catalog.projects.map((p) => (
                        <option key={p.projectId} value={p.projectId}>
                          Dự án: {p.projectName} ({p.experimentIds.length})
                        </option>
                      ))}
                    </select>
                  </label>
                  {projectChoice === '__new__' && (
                    <input
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="Tên dự án đích (VD: D1)..."
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-700 block">
                    Loạt khảo sát đích
                    <select
                      value={mode === 'split_series' ? '__new__' : seriesChoice}
                      disabled={mode === 'split_series'}
                      onChange={(e) => setSeriesChoice(e.target.value)}
                      className="w-full mt-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 min-h-[44px]"
                    >
                      <option value="__new__">+ Tạo / Chọn tên Loạt khảo sát mới</option>
                      <option value="__keep__">Giữ nguyên Loạt cũ</option>
                      {catalog.series.map((s) => (
                        <option key={s.seriesId} value={s.seriesId}>
                          Loạt có sẵn: {s.seriesName} ({s.experimentIds.length} mẻ)
                        </option>
                      ))}
                    </select>
                  </label>
                  {mode === 'assign' && seriesChoice === '__new__' && (
                    <p className="text-xs text-teal-800">Nhập tên loạt để xem các mẻ cũ trong cùng một ma trận khảo sát.</p>
                  )}
                  {(seriesChoice === '__new__' || mode === 'split_series') && (
                    <input
                      type="text"
                      value={newSeriesName}
                      onChange={(e) => setNewSeriesName(e.target.value)}
                      placeholder="Tên loạt đích (VD: Khảo sát điều kiện)..."
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                    />
                  )}
                </div>
              </>
            )}
          </div>

          {/* Warnings: Duplicate Codes, Cross-series Move, Emptied Source Projects */}
          {preview.duplicateCodes.length > 0 && (
            <div role="status" className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl p-3.5 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
              <span>
                Phát hiện mã phản ứng trùng nhau trong nhóm đích:{' '}
                <strong className="font-mono">{preview.duplicateCodes.map((d) => d.code).join(', ')}</strong>. Hệ thống giữ nguyên mã gốc (không tự đổi mã) để bảo toàn nhãn mẫu và sổ ghi chép.
              </span>
            </div>
          )}

          {preview.crossSeriesWarnings.length > 0 && (
            <div className="bg-indigo-50 border border-indigo-200 text-indigo-950 rounded-2xl p-3.5 text-xs font-semibold">
              Chuyển loạt đối với {preview.crossSeriesWarnings.length} phản ứng đang thuộc loạt khác:{' '}
              {preview.crossSeriesWarnings
                .map((w) => `${w.code} (${w.fromSeriesName} → ${w.toSeriesName})`)
                .join('; ')}
            </div>
          )}

          {preview.emptiedSourceProjects.length > 0 && (
            <label className="flex items-center gap-2.5 bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl p-3.5 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmEmptySourceProjects}
                onChange={(e) => setConfirmEmptySourceProjects(e.target.checked)}
                className="w-4 h-4 accent-amber-700"
              />
              <span>
                Xác nhận chuyển toàn bộ phản ứng khỏi dự án nguồn ({preview.emptiedSourceProjects.join(', ')})
              </span>
            </label>
          )}

          {/* Step 3: Mandatory Preview Table */}
          <div className="border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[640px]">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="p-3">Mã mẻ</th>
                  <th className="p-3">Dự án (Cũ → Mới)</th>
                  <th className="p-3">Loạt khảo sát (Cũ → Mới)</th>
                  <th className="p-3">Nhãn điều kiện riêng (tùy chỉnh)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {preview.rows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-slate-500">
                      Hãy chọn ít nhất 1 phản ứng ở mục 1 để xem trước thay đổi.
                    </td>
                  </tr>
                ) : (
                  preview.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="p-3 font-mono font-extrabold text-slate-900">{row.code}</td>
                      <td className="p-3">
                        <span className="text-slate-500">{row.oldProjectName || '—'}</span>
                        {' → '}
                        <strong className="text-teal-900">{row.newProjectName || '—'}</strong>
                      </td>
                      <td className="p-3">
                        <span className="text-slate-500">{row.oldSeriesName || '—'}</span>
                        {' → '}
                        <strong className="text-indigo-900">{row.newSeriesName || '—'}</strong>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={conditionLabelsById[row.id] ?? row.oldConditionLabel ?? ''}
                          onChange={(e) =>
                            setConditionLabelsById((prev) => ({ ...prev, [row.id]: e.target.value }))
                          }
                          placeholder="VD: DMF, 60°C, 1.5 Eq B..."
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs min-h-[36px]"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {resultFeedback && (
            <div
              role={resultFeedback.error ? 'alert' : 'status'}
              className={`rounded-2xl px-4 py-3 text-xs font-bold border flex items-center gap-2 ${
                resultFeedback.error
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{resultFeedback.message}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 flex-shrink-0">
          <span className="text-xs font-semibold text-slate-600">
            Tổng: <strong>{preview.totalCount}</strong> bản ghi · Sẽ cập nhật: <strong>{preview.changedCount}</strong> bản ghi
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeProjectOrganizerModal}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-200 min-h-[44px] cursor-pointer"
            >
              Đóng / Hủy
            </button>
            <button
              type="button"
              disabled={busy || !preview.canCommit || preview.changedCount === 0}
              onClick={handleCommit}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white min-h-[44px] cursor-pointer"
            >
              {busy ? 'Đang lưu...' : `Áp dụng cho ${preview.changedCount} phản ứng`}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
