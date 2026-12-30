import React, { useState, useMemo } from 'react';
import {
  GitBranch,
  AlertTriangle,
  ArrowRight,
  Plus,
  Trash2,
  FileText,
  FileSpreadsheet,
  Award
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { asArray } from '../domain/experiment.js';
import { formatDecimal } from '../domain/display.js';
import { downloadBlob } from '../services/downloads.js';
import {
  buildSynthesisSchemeGraph,
  computeOverallRouteYield,
  exportRunComparisonExcelXml,
  exportTopicResearchWordHtml
} from '../domain/synthesisScheme.js';

export function SynthesisSchemePanel({ onOpenExperiment }) {
  const { experiments, updateExperiment } = useExperiment();

  const [fromExpId, setFromExpId] = useState('');
  const [fromSampleId, setFromSampleId] = useState('');
  const [toExpId, setToExpId] = useState('');
  const [isLimitingLink, setIsLimitingLink] = useState(true);
  const [routeTargetId, setRouteTargetId] = useState('');
  const [topicReportTitle, setTopicReportTitle] = useState('BÁO CÁO TỔNG HỢP ĐỀ TÀI NGHIÊN CỨU HÓA DƯỢC');
  const [feedback, setFeedback] = useState(null);

  const graph = useMemo(() => buildSynthesisSchemeGraph(experiments), [experiments]);

  const stepsGrouped = useMemo(() => {
    const map = new Map();
    for (const node of graph.nodes) {
      const step = node.stepNumber || 1;
      if (!map.has(step)) map.set(step, []);
      map.get(step).push(node);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [graph.nodes]);

  const selectedFromExp = useMemo(
    () => experiments.find((e) => e.id === fromExpId) || null,
    [experiments, fromExpId]
  );

  const routeEval = useMemo(() => {
    const target =
      routeTargetId ||
      graph.nodes.filter((n) => n.outgoingCount === 0 && n.incomingCount > 0)[0]?.id ||
      '';
    return target ? computeOverallRouteYield(graph, target) : null;
  }, [graph, routeTargetId]);

  const handleLinkSteps = async (e) => {
    e.preventDefault();
    if (!fromExpId || !toExpId || fromExpId === toExpId) {
      setFeedback({ error: true, message: 'Chọn bước tiền chất và bước kế tiếp khác nhau.' });
      return;
    }
    const downstream = experiments.find((ex) => ex.id === toExpId);
    const upstream = experiments.find((ex) => ex.id === fromExpId);
    if (!downstream || !upstream) return;
    const smp = fromSampleId ? asArray(upstream.samples).find((s) => s.id === fromSampleId) : null;

    const existingPreds = asArray(downstream.stepPredecessors).filter(
      (p) => (typeof p === 'string' ? p : p?.experimentId) !== fromExpId
    );
    const nextPreds = [
      ...existingPreds,
      {
        experimentId: upstream.id,
        experimentCode: upstream.code || '',
        sampleId: smp?.id || null,
        sampleCode: smp?.sampleCode || '',
        isLimitingInput: isLimitingLink
      }
    ];

    const res = await updateExperiment(downstream.id, { stepPredecessors: nextPreds });
    if (res?.success) {
      setFeedback({
        error: false,
        message: `Đã nối bước ${upstream.code}${smp ? ` (Mẫu ${smp.sampleCode})` : ''} → ${downstream.code}.`
      });
    }
  };

  const handleRemoveEdge = async (edge) => {
    const downstream = experiments.find((ex) => ex.id === edge.toExperimentId);
    if (!downstream) return;
    const nextPreds = asArray(downstream.stepPredecessors).filter(
      (p) => (typeof p === 'string' ? p : p?.experimentId) !== edge.fromExperimentId
    );
    const nextStoich = asArray(downstream.stoichiometry).map((row) =>
      row?.sourceSampleRef?.experimentId === edge.fromExperimentId
        ? { ...row, sourceSampleRef: null }
        : row
    );
    await updateExperiment(downstream.id, {
      stepPredecessors: nextPreds,
      stoichiometry: nextStoich
    });
  };

  const handleExportFullTopicWord = () => {
    const html = exportTopicResearchWordHtml({
      topicTitle: topicReportTitle.trim() || 'BÁO CÁO TỔNG HỢP ĐỀ TÀI NGHIÊN CỨU HÓA DƯỢC',
      experiments
    });
    downloadBlob(
      new Blob(['\uFEFF' + html], { type: 'application/msword;charset=utf-8' }),
      `BaoCao_DeTai_MedChem_${new Date().toISOString().slice(0, 10)}.doc`
    );
  };

  const handleExportFullTopicExcel = () => {
    const xml = exportRunComparisonExcelXml(experiments, {
      title: topicReportTitle.trim() || 'BÁO CÁO ĐỀ TÀI HÓA DƯỢC'
    });
    downloadBlob(
      new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' }),
      `SoLieu_DeTai_MedChem_${new Date().toISOString().slice(0, 10)}.xls`
    );
  };

  return (
    <section
      aria-labelledby="synthesis-scheme-heading"
      className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
    >
      <div className="bg-slate-900 text-white px-4 py-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-teal-600 rounded-2xl">
            <GitBranch className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 id="synthesis-scheme-heading" className="text-base sm:text-lg font-extrabold">
              Sơ Đồ Tổng Hợp Nhiều Bước & Báo Cáo Toàn Đề Tài
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Truy vết chuỗi tổng hợp phân nhánh · Phát hiện vòng lặp & nguồn thiếu · Tính hiệu suất toàn tuyến có kiểm chứng tỷ lượng
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={experiments.length === 0}
            onClick={handleExportFullTopicExcel}
            className="bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl inline-flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Xuất Excel đề tài (.xls)</span>
          </button>
          <button
            type="button"
            disabled={experiments.length === 0}
            onClick={handleExportFullTopicWord}
            className="bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-white text-xs font-bold px-3.5 py-2.5 rounded-xl inline-flex items-center gap-1.5 min-h-[44px] cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>Xuất Báo cáo Đề tài Word (.doc)</span>
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-5">
        {/* Topic Title Input */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 text-xs">
          <span className="font-bold text-slate-700 whitespace-nowrap">Tên đề tài xuất báo cáo:</span>
          <input
            type="text"
            value={topicReportTitle}
            onChange={(e) => setTopicReportTitle(e.target.value)}
            className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 min-h-[40px]"
          />
        </div>

        {/* Cycle & Missing Source Warnings */}
        {graph.hasCycle && (
          <div role="alert" className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl p-4 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 flex-shrink-0 mt-0.5" />
            <span>
              Cảnh báo vòng lặp trong sơ đồ tổng hợp! Các phản ứng liên quan ({graph.cycleNodeIds.length} bước) đang tạo chu trình khép kín. Hệ thống tạm khóa phép nhân hiệu suất toàn tuyến cho tới khi gỡ liên kết vòng.
            </span>
          </div>
        )}

        {graph.missingSources.length > 0 && (
          <div role="alert" className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl p-4 text-xs font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
            <span>
              Phát hiện nguồn tiền chất bị thiếu hoặc đã chuyển vào thùng rác:{' '}
              {graph.missingSources
                .map((m) => `Bước ${m.downstreamCode} tham chiếu nguồn thiếu "${m.missingCode}"`)
                .join('; ')}
            </span>
          </div>
        )}

        {/* Connect Two Synthesis Steps Form */}
        <form onSubmit={handleLinkSteps} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
          <h3 className="font-extrabold text-slate-900">
            Liên kết sản phẩm bước trước → chất đầu bước tiếp theo
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <select
              value={fromExpId}
              onChange={(e) => {
                setFromExpId(e.target.value);
                setFromSampleId('');
              }}
              className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold min-h-[42px]"
            >
              <option value="">1. Chọn phản ứng tiền chất...</option>
              {experiments.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.code} · {ex.targetMolecule?.name || ex.title}
                </option>
              ))}
            </select>

            <select
              value={fromSampleId}
              onChange={(e) => setFromSampleId(e.target.value)}
              className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
            >
              <option value="">Mẫu trung gian (tùy chọn)...</option>
              {asArray(selectedFromExp?.samples).map((smp) => (
                <option key={smp.id} value={smp.id}>
                  {smp.sampleCode} (còn {smp.remainingAmount || '—'} {smp.amountUnit})
                </option>
              ))}
            </select>

            <select
              value={toExpId}
              onChange={(e) => setToExpId(e.target.value)}
              className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-semibold min-h-[42px]"
            >
              <option value="">2. Chọn phản ứng bước sau...</option>
              {experiments
                .filter((ex) => ex.id !== fromExpId)
                .map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.code} · {ex.title}
                  </option>
                ))}
            </select>

            <button
              type="submit"
              className="bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl px-4 py-2 min-h-[42px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nối bước tổng hợp</span>
            </button>
          </div>
          <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isLimitingLink}
              onChange={(e) => setIsLimitingLink(e.target.checked)}
              className="accent-teal-600"
            />
            <span>Tiền chất này là chất giới hạn thuộc chuỗi tuyến tính chính (LLS) của bước sau</span>
          </label>
        </form>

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

        {/* Overall Multi-Step Route Yield Calculator */}
        <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-2.5 text-xs text-teal-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold flex items-center gap-1.5 text-sm">
              <Award className="w-4 h-4 text-teal-700" />
              <span>Tính Hiệu Suất Toàn Tuyến (Overall Multi-Step Yield)</span>
            </span>
            <select
              value={routeTargetId}
              onChange={(e) => setRouteTargetId(e.target.value)}
              className="bg-white border border-teal-300 rounded-xl px-3 py-1.5 font-bold text-slate-900 min-h-[38px]"
            >
              <option value="">Tự chọn bước cuối cùng...</option>
              {graph.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  Tính đến bước: {n.code} ({n.targetName || n.title})
                </option>
              ))}
            </select>
          </div>

          {routeEval ? (
            routeEval.computable ? (
              <div className="bg-white border border-teal-200 rounded-xl p-3 space-y-1">
                <div className="text-base font-mono tabular-nums font-extrabold text-emerald-800">
                  Hiệu suất toàn tuyến: {formatDecimal(routeEval.yieldPercent)}%
                </div>
                <div className="font-mono text-slate-700">
                  Chuỗi bước: {routeEval.steps.map((s) => `${s.code} (${formatDecimal(s.isolatedYield)}%)`).join(' → ')}
                </div>
              </div>
            ) : (
              <p className="font-semibold text-amber-950 bg-amber-50 border border-amber-200 rounded-xl p-3">
                {routeEval.reason}
              </p>
            )
          ) : (
            <p className="text-teal-900">Nối ít nhất 2 bước phản ứng để tính hiệu suất toàn tuyến.</p>
          )}
        </div>

        {/* Visual Step-by-Step DAG Columns */}
        <div className="overflow-x-auto pb-2">
          <div className="flex items-start gap-4 min-w-max">
            {stepsGrouped.map(([stepNum, stepNodes]) => (
              <div key={stepNum} className="w-72 bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
                <div className="font-extrabold text-xs uppercase tracking-wide text-slate-700 border-b border-slate-200 pb-2">
                  Bậc tổng hợp #{stepNum} ({stepNodes.length} phản ứng)
                </div>
                {stepNodes.map((node) => (
                  <article
                    key={node.id}
                    className={`rounded-xl border p-3 bg-white space-y-2 text-xs shadow-2xs ${
                      node.inCycle ? 'border-rose-400' : node.isOptimal ? 'border-amber-400' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenExperiment?.(node.id)}
                        className="font-mono font-extrabold text-xs bg-slate-900 hover:bg-teal-700 text-white px-2.5 py-1 rounded-lg cursor-pointer"
                      >
                        {node.code}
                      </button>
                      <span className="font-mono tabular-nums font-bold text-emerald-800">
                        {node.isolatedYield != null ? `${formatDecimal(node.isolatedYield)}%` : 'Chưa tinh chế'}
                      </span>
                    </div>
                    <div className="font-bold text-slate-900">{node.targetName || node.title}</div>
                    {node.samples.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {node.samples.map((smp) => (
                          <span
                            key={smp.id}
                            className="text-[10px] font-mono font-bold bg-teal-50 text-teal-950 border border-teal-200 px-2 py-0.5 rounded"
                          >
                            {smp.sampleCode}
                            {smp.remainingAmount ? ` · còn ${formatDecimal(smp.remainingAmount)}${smp.amountUnit}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* Active Step Links Table */}
        {graph.edges.length > 0 && (
          <div className="space-y-2 text-xs">
            <h4 className="font-extrabold text-slate-800">Các liên kết bước hiện có ({graph.edges.length}):</h4>
            <div className="flex flex-wrap gap-2">
              {graph.edges.map((edge) => (
                <div
                  key={edge.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 inline-flex items-center gap-2 font-mono"
                >
                  <strong className="text-slate-900">{edge.fromCode}</strong>
                  {edge.sampleCode && <span className="text-teal-800">({edge.sampleCode})</span>}
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  <strong className="text-indigo-900">{edge.toCode}</strong>
                  <button
                    type="button"
                    onClick={() => void handleRemoveEdge(edge)}
                    title="Gỡ liên kết bước này"
                    className="text-rose-600 hover:text-rose-800 ml-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
