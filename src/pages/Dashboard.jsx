import { buildRunComparisonMatrix } from '../domain/runComparison.js';
import { LiveReactionTimerText } from '../components/LiveClockBadge';
import { SynthesisSchemePanel } from '../components/SynthesisSchemePanel';
import { BatchActions, AdvancedFilters } from '../components/BatchActions';
import { sortExperimentsStable } from '../domain/labWorkbench';
import { emptyAdvancedFilterState, filterExperimentsAdvanced } from '../domain/synthesisScheme';
import { formatDecimal } from '../domain/display.js';
import React, { useState, useEffect, useMemo } from 'react';
import {
  FlaskConical,
  Plus,
  Search,
  Clock,
  Award,
  User,
  Copy,
  Trash2,
  RotateCcw,
  Eye,
  CheckCircle2,
  Activity,
  Layers,
  Smartphone,
  Tablet,
  Laptop,
  Pin,
  RefreshCw,
  FolderKanban,
  QrCode,
  Columns3
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useAuth } from '../context/AuthContext';
import { useDevice } from '../context/DeviceContext';

import { TodayWorkbenchPanel } from '../components/TodayWorkbenchPanel.jsx';
import { ExperimentSyncBadge } from '../components/ExperimentSyncBadge.jsx';
import { SampleRegistryPanel } from '../components/SampleRegistryPanel.jsx';
import { RunComparisonPanel } from '../components/RunComparisonPanel.jsx';

export const Dashboard = ({ onSelectExperiment, onOpenNewModal, comparison, dashboardTarget, onLabel }) => {
  const {
    experiments,
    dataLoadState,
    trashedExperiments = [],
    openTemplateBuilder,
    protocolTemplates = [],
    togglePinExperiment,
    savingIdsSet,
    openConflictDialog,
    summaryCachedAt,
    cloudReconciled,
    cloudReconciledAt,
    syncNow,
    isSyncing,
    moveToTrash,
    restoreExperiment,
    permanentlyDeleteExperiment,
    emptyTrash,
    allUserSamples = []
  } = useExperiment();
  const { currentUser } = useAuth();
  const { isIPhone, isIPad, isMac, deviceLabel } = useDevice();

  const [dashboardTab, setDashboardTab] = useState('projects'); // 'projects' | 'samples' | 'compare'
  useEffect(() => {
    if (!dashboardTarget) return;
    setDashboardTab(dashboardTarget.tab);
    if (dashboardTarget.tab === 'projects') setStatusFilter('all');
    else document.getElementById('tab-dashboard-groups')?.scrollIntoView({block:'center'});
  }, [dashboardTarget]);
  useEffect(() => {
    const labels = {projects:'Trang chủ', groups:'Nhóm đã gom', samples:'Sổ mẫu', compare:'So sánh', scheme:'Sơ đồ & Đề tài'};
    onLabel?.(labels[dashboardTab]);
  }, [dashboardTab, onLabel]);
  const [compareSeriesId, setCompareSeriesId] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [groupBySeries, setGroupBySeries] = useState(false);
  const [seriesFilter, setSeriesFilter] = useState('all');
  const [compareIds, setCompareIds] = useState(null);
  const compare = ids => {
    setCompareSeriesId('all');
    setCompareIds(ids);
    setDashboardTab('compare');
  };
  useEffect(() => { if (comparison) compare(comparison.ids); }, [comparison]);
  const filterKey = 'lab.filters.' + currentUser?.uid;
  const [advanced, setAdvanced] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(filterKey)) || emptyAdvancedFilterState(); }
    catch { return emptyAdvancedFilterState(); }
  });
  useEffect(() => {
    try { sessionStorage.setItem(filterKey, JSON.stringify(advanced)); } catch {}
  }, [advanced, filterKey]);
  const [selected, select] = useState([]);
  const toggle = id => select(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  useEffect(() => select([]), [statusFilter, searchTerm, seriesFilter, advanced]);
  const archive = statusFilter === 'archived';
  const isTrashView = statusFilter === 'trash';
  const sourceList = isTrashView ? trashedExperiments : experiments;

  const seriesOptions = useMemo(() => {
    const map = new Map();
    for (const exp of experiments) {
      if (exp.seriesId && exp.seriesName && !map.has(exp.seriesId)) {
        map.set(exp.seriesId, exp.seriesName);
      }
    }
    return [...map.entries()];
  }, [experiments]);

  // Filtered experiments
  const matching = sourceList.filter((exp) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      (exp.title || '').toLowerCase().includes(q) ||
      (exp.code || '').toLowerCase().includes(q) ||
      (exp.projectName || '').toLowerCase().includes(q) ||
      (exp.seriesName || '').toLowerCase().includes(q) ||
      (exp.conditionLabel || '').toLowerCase().includes(q) ||
      (exp.researcher || '').toLowerCase().includes(q) ||
      (exp.creatorName || '').toLowerCase().includes(q);

    if (isTrashView) return matchesSearch;
    const matchesStatus = archive ? exp.archived : statusFilter === 'all' || exp.status === statusFilter;
    const matchesSeries = seriesFilter === 'all' || exp.seriesId === seriesFilter;
    return matchesSearch && matchesStatus && matchesSeries;
  });

  const filtered = sortExperimentsStable(isTrashView ? matching :
    filterExperimentsAdvanced(matching, {...advanced, includeArchived:archive}));
  const selectedIds = filtered.map(e => e.id).filter(id => selected.includes(id));
  // Calculate quick stats
  const totalCount = dataLoadState === 'ready' ? experiments.length : '—';
  const runningCount = dataLoadState === 'ready' ? experiments.filter((e) => e.status === 'running').length : '—';
  const completedCount = dataLoadState === 'ready' ? experiments.filter((e) => e.status === 'completed').length : '—';

  // Average yield calculation
  const yields = experiments
    .map((e) => e.columnAndYield?.eppendorfYield?.yieldPercent)
    .filter((y) => typeof y === 'number' && y > 0);
  const avgYield =
    yields.length > 0 ? formatDecimal(yields.reduce((a, b) => a + b, 0) / yields.length) : '--';

  const formatTrashDate = (isoStr) => {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      return d.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch (e) {
      return '';
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'running':
        return (
          <span className="bg-emerald-100 text-emerald-800 text-xs px-2.5 py-1 rounded-full font-semibold flex items-center gap-1.5 border border-emerald-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Đang khuấy
          </span>
        );
      case 'paused':
        return (
          <span className="bg-amber-100 text-amber-800 text-xs px-2.5 py-1 rounded-full font-semibold flex items-center gap-1.5 border border-amber-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
            Tạm dừng
          </span>
        );
      case 'workup':
        return (
          <span className="bg-blue-100 text-blue-800 text-xs px-2.5 py-1 rounded-full font-semibold border border-blue-300 whitespace-nowrap">
            Xử lý thô
          </span>
        );
      case 'purification':
        return (
          <span className="bg-purple-100 text-purple-800 text-xs px-2.5 py-1 rounded-full font-semibold border border-purple-300 whitespace-nowrap">
            Sắc ký cột
          </span>
        );
      case 'completed':
        return (
          <span className="bg-slate-100 text-slate-800 text-xs px-2.5 py-1 rounded-full font-semibold flex items-center gap-1 border border-slate-300 whitespace-nowrap">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Hoàn thành
          </span>
        );
      default:
        return (
          <span className="bg-slate-100 text-slate-700 text-xs px-2.5 py-1 rounded-full font-semibold border border-slate-200 whitespace-nowrap">
            Bản nháp
          </span>
        );
    }
  };

  const DeviceIcon = isIPhone ? Smartphone : isIPad ? Tablet : Laptop;

  return (
    <div
      className={`mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6 ${
        isMac ? 'max-w-[1440px]' : isIPad ? 'max-w-6xl' : 'max-w-xl'
      }`}
    >
      {/* Top Banner & Quick Instrument Overview */}
      <div className="bg-slate-900 rounded-3xl p-4 sm:p-6 text-white shadow-lg border border-slate-800 relative overflow-hidden">
        <div
          className={`flex ${
            isIPhone ? 'flex-col gap-3.5' : 'flex-row items-center justify-between gap-5'
          }`}
        >
          <div>
            <div className="inline-flex items-center gap-1.5 bg-slate-800/90 border border-slate-700 text-teal-300 text-[11px] font-semibold px-2.5 py-1 rounded-full mb-2">
              <DeviceIcon className="w-3.5 h-3.5 text-teal-400" />
              <span>Chế độ {deviceLabel}</span>
            </div>
            <h1
              className={`font-extrabold tracking-tight text-white ${
                isIPhone ? 'text-xl' : isIPad ? 'text-2xl' : 'text-3xl'
              }`}
            >
              Sổ Tay Nghiên Cứu Tổng Hợp Hóa Dược
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl">
              Ghi chép quy trình thực nghiệm, giám sát sắc ký bản mỏng, sắc ký cột và hiệu suất sản phẩm.
            </p>
          </div>

          <div className={`flex flex-wrap items-center gap-2.5 flex-shrink-0 ${isIPhone ? 'w-full' : ''}`}>
            <button
              type="button"
              onClick={() => openTemplateBuilder(experiments[0]?.id || null)}
              className={`bg-slate-800 hover:bg-slate-700 text-teal-200 border border-slate-700 font-bold px-4 py-3 rounded-2xl shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer min-h-[46px] text-xs sm:text-sm ${
                isIPhone ? 'flex-1' : ''
              }`}
              title="Tạo lần chạy mới từ mẫu quy trình hoặc tạo loạt A/B/C so sánh biến"
            >
              <Copy className="w-4 h-4 text-teal-400" />
              <span>Từ mẫu / Loạt A-B-C{protocolTemplates.length > 0 ? ` (${protocolTemplates.length})` : ''}</span>
            </button>

            <button
              onClick={onOpenNewModal}
              className={`bg-teal-600 hover:bg-teal-500 active:bg-teal-700 text-white font-bold px-5 py-3 rounded-2xl shadow-md flex items-center justify-center gap-2 transition-all transform active:scale-95 cursor-pointer min-h-[46px] text-xs sm:text-sm ${
                isIPhone ? 'flex-1' : ''
              }`}
            >
              <Plus className="w-5 h-5" />
              <span>Tạo Thí Nghiệm Mới</span>
            </button>
          </div>
        </div>

        {/* Unified Laboratory Metric Instrument Bar */}
        <div
          className={`grid gap-2.5 sm:gap-4 mt-4 sm:mt-5 pt-4 sm:pt-5 border-t border-slate-800 ${
            isIPhone ? 'grid-cols-2' : 'grid-cols-4'
          }`}
        >
          <div className="bg-slate-800/60 p-3 rounded-2xl border border-slate-800">
            <div className="text-slate-400 text-xs font-medium flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-teal-400" /> Tổng phản ứng
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-white font-mono tabular-nums mt-1">
              {totalCount}
            </div>
          </div>

          <div className="bg-slate-800/60 p-3 rounded-2xl border border-slate-800">
            <div className="text-slate-400 text-xs font-medium flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-400" /> Đang khuấy
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-emerald-400 font-mono tabular-nums mt-1">
              {runningCount}
            </div>
          </div>

          <div className="bg-slate-800/60 p-3 rounded-2xl border border-slate-800">
            <div className="text-slate-400 text-xs font-medium flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" /> Hoàn thành
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-sky-400 font-mono tabular-nums mt-1">
              {completedCount}
            </div>
          </div>

          <div className="bg-slate-800/60 p-3 rounded-2xl border border-slate-800">
            <div className="text-slate-400 text-xs font-medium flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-amber-400" /> Hiệu suất TB
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-amber-400 font-mono tabular-nums mt-1">
              {avgYield}
              {avgYield !== '--' ? '%' : ''}
            </div>
          </div>
        </div>
      </div>

      {/* Primary Lab Workspace Tabs: Trực bàn & Dự án | Sổ mẫu & QR | So sánh & Báo cáo loạt */}
      <div
        role="tablist"
        aria-label="Không gian làm việc Sổ tay Hóa Dược"
        onKeyDown={(e) => {
          const order = ['projects', 'groups', 'samples', 'scheme', 'compare'];
          const idx = order.indexOf(dashboardTab);
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            const next = order[(idx + 1) % order.length];
            setDashboardTab(next);
            document.getElementById(`tab-dashboard-${next}`)?.focus();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            const prev = order[(idx - 1 + order.length) % order.length];
            setDashboardTab(prev);
            document.getElementById(`tab-dashboard-${prev}`)?.focus();
          }
        }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xs px-2 pt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
      >
        {[
          {
            id: 'projects',
            label: 'Dự án & Trực bàn',
            badge: dataLoadState === 'ready' ? experiments.length : '…',
            icon: FlaskConical
          },
          {
            id: 'groups', label: 'Nhóm đã gom', icon: Columns3
          }, {
            id: 'samples',
            label: 'Sổ mẫu & Quét QR',
            badge: allUserSamples.length,
            icon: QrCode
          },
          {
            id: 'scheme', label: 'Sơ đồ & Đề tài', icon: FlaskConical
          }, {
            id: 'compare',
            label: 'So sánh & Báo cáo loạt',
            badge: seriesOptions.length > 0 ? `${seriesOptions.length} loạt` : null,
            icon: Columns3
          }
        ].map((tabItem) => {
          const TabIcon = tabItem.icon;
          const selected = dashboardTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              id={`tab-dashboard-${tabItem.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setDashboardTab(tabItem.id)}
              className={`relative flex-none px-4 py-3 text-xs sm:text-sm font-bold flex items-center gap-2 min-h-[46px] cursor-pointer transition-colors border-b-3 ${
                selected
                  ? 'border-teal-600 text-teal-900 bg-teal-50/50 rounded-t-xl'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
              }`}
            >
              <TabIcon className={`w-4 h-4 flex-shrink-0 ${selected ? 'text-teal-700' : 'text-slate-500'}`} />
              <span className="whitespace-nowrap">{tabItem.label}</span>
              {tabItem.badge !== null && tabItem.badge !== undefined && (
                <span
                  className={`text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full border ${
                    selected
                      ? 'bg-teal-100 text-teal-950 border-teal-300 font-extrabold'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {tabItem.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {dashboardTab === 'groups' && (
        <ResearchGroups target={dashboardTarget} experiments={experiments} loadState={dataLoadState} open={onSelectExperiment} compare={compare} />
      )}
      {dashboardTab === 'samples' && (
        <div role="tabpanel" id="panel-dashboard-samples" aria-labelledby="tab-dashboard-samples">
          <SampleRegistryPanel mode="global" onOpenExperiment={onSelectExperiment} />
        </div>
      )}

      {dashboardTab === 'scheme' && <SynthesisSchemePanel onOpenExperiment={onSelectExperiment} />}
      {dashboardTab === 'compare' && (
        <div role="tabpanel" id="panel-dashboard-compare" aria-labelledby="tab-dashboard-compare">
          <RunComparisonPanel initialSelectedIds={compareIds} initialSeriesId={compareSeriesId} onOpenExperiment={onSelectExperiment} />
        </div>
      )}

      {dashboardTab === 'projects' && (
        <div
          role="tabpanel"
          id="panel-dashboard-projects"
          aria-labelledby="tab-dashboard-projects"
          className="space-y-4 sm:space-y-6"
        >
      {/* TODAY IN THE LAB OPERATIONAL WORKBENCH (P0) */}
      {!isTrashView && (
        <>
          <BatchActions list={filtered} selectedIds={selectedIds} select={select} compare={compare} archive={archive} />
          {!archive && <TodayWorkbenchPanel selectedIds={selectedIds} onToggleSelectId={id => filtered.some(e => e.id === id) ? toggle(id) : alert('Hãy bỏ bộ lọc trước khi chọn mẻ này.')} onOpenExperimentAction={onSelectExperiment} />}
        </>
      )}

      {/* Scope Filter, Fast Account List Freshness & Search Toolbar */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl shadow-sm border border-slate-200 space-y-3">
        {/* User Identity & Fast Summary Cache / Cloud Reconciliation Timestamp */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold text-xs uppercase shadow-xs flex-shrink-0">
              {(currentUser?.displayName || currentUser?.email || 'U')[0]}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-800 flex flex-wrap items-center gap-2">
                <span>{currentUser?.displayName || 'Nghiên cứu viên'}</span>
                {currentUser?.studentId && (
                  <span className="text-[10px] bg-teal-50 text-teal-800 font-mono font-bold px-2 py-0.5 rounded-full border border-teal-200">
                    MSSV: {currentUser.studentId}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                {cloudReconciled && cloudReconciledAt
                  ? `Đã đối chiếu đám mây lúc ${cloudReconciledAt.toLocaleTimeString('vi-VN')}`
                  : summaryCachedAt
                  ? `Mở nhanh danh sách lưu lúc ${new Date(summaryCachedAt).toLocaleTimeString('vi-VN')} · Đang đối chiếu cloud…`
                  : currentUser?.email || 'Danh sách thí nghiệm cá nhân'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isTrashView && (
              <button
                type="button"
                onClick={() => setGroupBySeries((v) => !v)}
                className={`text-xs font-bold px-3 py-1.5 rounded-xl border flex items-center gap-1.5 min-h-[38px] transition-colors cursor-pointer ${
                  groupBySeries
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <FolderKanban className="w-3.5 h-3.5" />
                <span>Gom theo Loạt</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void syncNow?.()}
              disabled={isSyncing}
              className="text-xs font-semibold px-3 py-1.5 rounded-xl border bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 flex items-center gap-1.5 min-h-[38px] cursor-pointer"
              title="Đối chiếu dữ liệu mới nhất với đám mây"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-teal-700' : 'text-slate-500'}`} />
              <span>Đối chiếu</span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`text-xs font-semibold px-3 py-1.5 rounded-xl border min-h-[38px] transition-colors cursor-pointer ${
                !isTrashView
                  ? 'bg-teal-50 text-teal-900 border-teal-200'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {dataLoadState === 'ready' ? experiments.length : '…'} dự án chính
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(isTrashView ? 'all' : 'trash')}
              className={`text-xs font-bold px-3 py-1.5 rounded-xl border flex items-center gap-1.5 min-h-[38px] transition-colors cursor-pointer ${
                isTrashView
                  ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                  : trashedExperiments.length > 0
                  ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
              title="Mở thùng rác để xem hoặc khôi phục dự án đã xóa"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Thùng rác ({trashedExperiments.length})</span>
            </button>
          </div>
        </div>

        {/* Search Input & Status Buttons */}
        <div
          className={`flex ${
            isIPhone ? 'flex-col' : 'flex-row items-center justify-between'
          } gap-3`}
        >
          {/* Search Input + Series Filter */}
          <div className={`flex flex-wrap items-center gap-2 ${isIPhone ? 'w-full' : ''}`}>
            <div className={`relative ${isIPhone ? 'w-full' : isIPad ? 'w-64' : 'w-80'}`}>
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={
                  isTrashView
                    ? 'Tìm dự án trong thùng rác...'
                    : 'Tìm theo mã, tên, dự án, loạt...'
                }
                className="w-full bg-slate-50 border border-slate-200 focus:border-teal-600 rounded-xl pl-10 pr-3 py-2 text-xs sm:text-sm focus:outline-none min-h-[42px]"
              />
            </div>

            {!isTrashView && seriesOptions.length > 0 && (
              <select
                value={seriesFilter}
                onChange={(e) => setSeriesFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 min-h-[42px]"
                title="Lọc theo loạt phản ứng"
              >
                <option value="all">Tất cả loạt ({seriesOptions.length})</option>
                {seriesOptions.map(([sid, sname]) => (
                  <option key={sid} value={sid}>
                    Loạt: {sname}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!isTrashView && <AdvancedFilters value={advanced} change={setAdvanced} />}
          {/* Status Filter Buttons + Trash Tab */}
          <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-0.5 no-scrollbar">
            {[
              { id: 'all', label: 'Tất cả' },
              { id: 'running', label: 'Đang khuấy' },
              { id: 'paused', label: 'Tạm dừng' },
              { id: 'workup', label: 'Xử lý thô' },
              { id: 'completed', label: 'Hoàn thành' }, {id:'archived',label:'Đã lưu trữ'}
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors min-h-[40px] cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setStatusFilter('trash')}
              className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors min-h-[40px] flex items-center gap-1.5 cursor-pointer ${
                isTrashView
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Thùng rác ({trashedExperiments.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* TRASH MANAGEMENT BANNER WHEN VIEWING TRASH */}
      {isTrashView && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl flex-shrink-0 mt-0.5">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-rose-950 flex items-center gap-2">
                <span>Thùng rác dự án ({trashedExperiments.length})</span>
              </h2>
              <p className="text-xs text-rose-800 mt-0.5 leading-relaxed">
                Các dự án bạn xóa sẽ nằm tạm tại đây để tránh xóa nhầm. Bạn có thể bấm vào từng dự án để xem lại chi tiết, nhấn <strong>Khôi phục</strong> để đưa về danh sách chính, hoặc nhấn <strong>Dọn sạch thùng rác</strong> để xóa vĩnh viễn khỏi cơ sở dữ liệu đám mây.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {trashedExperiments.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      `Bạn có chắc chắn muốn DỌN SẠCH THÙNG RÁC (${trashedExperiments.length} dự án)?\n\nToàn bộ các dự án trong thùng rác sẽ bị xóa hoàn toàn trên cơ sở dữ liệu đám mây và không thể khôi phục!`
                    )
                  ) {
                    emptyTrash();
                  }
                }}
                className="bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer min-h-[42px] w-full sm:w-auto"
              >
                <Trash2 className="w-4 h-4" />
                <span>Dọn sạch thùng rác ({trashedExperiments.length})</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Experiment Cards Grid (Flat or Grouped by Series) */}
      {dataLoadState !== 'ready' && !filtered.length ? <p role="status" className="text-center p-8 text-slate-600">{dataLoadState === 'error' ? 'Chưa tải được danh sách thí nghiệm. Hãy thử tải lại dữ liệu bằng nút phía trên.' : 'Đang tải danh sách thí nghiệm…'}</p> : filtered.length > 0 ? (
        (() => {
          const renderCard = (exp) => {
            const activeReagents = (exp.stoichiometry || []).filter(
              (r) => r.type !== 'base_acid' && r.type !== 'solvent'
            );
            const limiting =
              activeReagents.find((r) => r.isLimiting) || activeReagents[0];
            const expMoleUnit = exp.units?.mole || 'mol';
            const limitingMolesVal = Number(limiting?.moles) || 0;
            const scaleMmol =
              expMoleUnit === 'mmol' ? limitingMolesVal : limitingMolesVal * 1000;
            const yieldPct = exp.columnAndYield?.eppendorfYield?.yieldPercent;

            const tlcCount =
              typeof exp._cachedTlcCount === 'number'
                ? exp._cachedTlcCount
                : exp.tlcTimeline?.length || 0;

            return (
              <div
                key={exp.id}
                onClick={() => onSelectExperiment(exp.id)}
                className={`bg-white rounded-2xl border shadow-sm hover:shadow-md transition-all p-4 sm:p-5 flex flex-col justify-between cursor-pointer group ${
                  isTrashView
                    ? 'border-rose-200 hover:border-rose-400 bg-rose-50/20'
                    : exp.pinned
                    ? 'border-teal-400 bg-teal-50/20'
                    : 'border-slate-200 hover:border-teal-400'
                }`}
              >
                <div>
                  {!isTrashView && <label onClick={e=>e.stopPropagation()} className="inline-flex min-h-[44px] gap-2 items-center text-sm text-teal-800">
                    <input className="size-5" type="checkbox" checked={selectedIds.includes(exp.id)} onChange={()=>toggle(exp.id)}/>Chọn {exp.code}
                  </label>}
                  {/* Top Bar: Code + Status + Sync Status */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-mono tabular-nums font-bold text-xs px-2.5 py-1 rounded-lg border ${
                          isTrashView
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : 'bg-teal-50 text-teal-900 border-teal-200'
                        }`}
                      >
                        {exp.code || 'EXP'}
                      </span>
                      {exp.templateSource?.version && (
                        <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded">
                          Mẫu v{exp.templateSource.version}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isTrashView && (
                        <ExperimentSyncBadge
                          experiment={exp}
                          isSavingNow={savingIdsSet?.has(exp.id)}
                          onOpenConflict={openConflictDialog}
                          compact
                        />
                      )}
                      {isTrashView ? (
                        <span className="bg-rose-100 text-rose-800 text-[11px] px-2.5 py-1 rounded-full font-bold border border-rose-300 whitespace-nowrap">
                          Trong thùng rác
                        </span>
                      ) : (
                        getStatusBadge(exp.status)
                      )}
                    </div>
                  </div>

                  {/* Title */}
                  <h3 className="text-base font-bold text-slate-900 group-hover:text-teal-700 transition-colors line-clamp-2">
                    {exp.title || 'Thí nghiệm chưa đặt tên'}
                  </h3>

                  {/* Project / Series / Variable Condition Tags */}
                  {(exp.projectName || exp.seriesName || exp.conditionLabel) && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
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

                  {/* Researcher, Date & Lab Room */}
                  <div className="flex items-center justify-between text-xs text-slate-500 mt-2">
                    <div className="flex items-center gap-1.5 truncate">
                      <User className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                      <span className="truncate">{exp.researcher || 'Nghiên cứu viên'}</span>
                    </div>
                    {exp.trashedAt && isTrashView ? (
                      <span className="text-[11px] text-rose-700 font-medium truncate ml-2">
                        Xóa lúc: {formatTrashDate(exp.trashedAt)}
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 ml-2">
                        {exp.date}
                      </span>
                    )}
                  </div>

                  {/* Chemistry Key Indicators */}
                  <div className="mt-3.5 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-slate-50 p-2.5 rounded-xl">
                      <span className="text-slate-400 text-[11px] block">Chất giới hạn:</span>
                      <span className="font-semibold text-slate-800 truncate block">
                        {limiting?.name || 'Chưa chọn'}
                      </span>
                    </div>

                    <div className="bg-slate-50 p-2.5 rounded-xl">
                      <span className="text-slate-400 text-[11px] block">Quy mô:</span>
                      <span className="font-mono tabular-nums font-bold text-teal-700">
                        {scaleMmol > 0
                          ? `${formatDecimal(scaleMmol)} mmol`
                          : '--'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bottom Bar: Stats & Quick Actions */}
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                  <div className="flex items-center gap-3 text-slate-500">
                    <span className="flex items-center gap-1 font-mono tabular-nums" title="Tổng thời gian khuấy">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <LiveReactionTimerText reactionTimer={exp.reactionTimer} mode="hours" />
                    </span>
                    <span className="flex items-center gap-1 font-mono tabular-nums" title="Số bản sắc ký">
                      <Layers className="w-3.5 h-3.5 text-slate-400" />
                      {tlcCount} TLC
                    </span>
                    {yieldPct ? (
                      <span
                        className="flex items-center gap-1 text-emerald-700 font-bold font-mono tabular-nums"
                        title="Hiệu suất"
                      >
                        <Award className="w-3.5 h-3.5" />
                        {formatDecimal(yieldPct)}%
                      </span>
                    ) : null}
                  </div>

                  {/* Action Buttons: Normal View vs Trash View */}
                  <div
                    className="flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isTrashView ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectExperiment(exp.id)}
                          className="px-2.5 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl font-semibold transition-colors min-h-[40px] flex items-center gap-1 cursor-pointer"
                          title="Xem chi tiết nội dung dự án"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Xem</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => restoreExperiment(exp.id)}
                          className="px-2.5 py-1.5 text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl font-bold transition-colors min-h-[40px] flex items-center gap-1 cursor-pointer"
                          title="Khôi phục dự án về danh sách chính"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Khôi phục</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                `Xóa vĩnh viễn dự án "${exp.code}: ${exp.title}" khỏi cơ sở dữ liệu?\n\nLưu ý: Hành động này sẽ xóa hoàn toàn dữ liệu trên đám mây và không thể khôi phục!`
                              )
                            ) {
                              permanentlyDeleteExperiment(exp.id);
                            }
                          }}
                          className="p-2 text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                          title="Xóa hoàn toàn khỏi cơ sở dữ liệu"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => togglePinExperiment(exp.id)}
                          className={`p-2 rounded-xl transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer ${
                            exp.pinned
                              ? 'bg-teal-600 text-white'
                              : 'text-slate-500 hover:bg-slate-100 hover:text-teal-700'
                          }`}
                          title={exp.pinned ? 'Bỏ ghim khỏi Hôm nay ở lab' : 'Ghim lên Hôm nay ở lab'}
                        >
                          <Pin className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openTemplateBuilder(exp.id)}
                          className="p-2 text-teal-800 hover:bg-teal-50 rounded-xl transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                          title="Tạo lần chạy mới / Loạt A-B-C từ phản ứng này"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                `Chuyển thí nghiệm "${exp.code}: ${exp.title}" vào Thùng rác?\n(Nếu xóa nhầm, bạn có thể vào mục Thùng rác để xem lại hoặc khôi phục)`
                              )
                            ) {
                              moveToTrash(exp.id);
                            }
                          }}
                          className="p-2 text-rose-700 hover:bg-rose-50 rounded-xl transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                          title="Chuyển vào thùng rác"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          };

          if (groupBySeries && !isTrashView) {
            const grouped = new Map();
            for (const exp of filtered) {
              const key = exp.seriesId || '__ungrouped__';
              const title = exp.seriesName || 'Phản ứng độc lập (chưa gắn loạt)';
              if (!grouped.has(key)) grouped.set(key, { key, title, projectName: exp.projectName || '', items: [] });
              grouped.get(key).items.push(exp);
            }
            return (
              <div className="space-y-6">
                {[...grouped.values()].map((grp) => (
                  <section key={grp.key} className="bg-white/70 border border-slate-200 rounded-3xl p-4 sm:p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                            {grp.title}
                          </h3>
                          <span className="text-xs font-mono tabular-nums bg-indigo-50 text-indigo-900 border border-indigo-200 px-2 py-0.5 rounded-full font-bold">
                            {grp.items.length} lần chạy
                          </span>
                          {grp.projectName && (
                            <span className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md font-semibold">
                              Dự án: {grp.projectName}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {grp.items.length >= 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCompareIds(null);
                              setCompareSeriesId(grp.key === '__ungrouped__' ? 'all' : grp.key);
                              setDashboardTab('compare');
                            }}
                            className="text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3.5 py-2 rounded-xl flex items-center gap-1.5 min-h-[42px] cursor-pointer"
                          >
                            <Columns3 className="w-3.5 h-3.5 text-indigo-700" />
                            <span>So sánh loạt này</span>
                          </button>
                        )}
                        {grp.items[0] && (
                          <button
                            type="button"
                            onClick={() => openTemplateBuilder(grp.items[0].id)}
                            className="text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white px-3.5 py-2 rounded-xl flex items-center gap-1.5 min-h-[42px] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>+ Thêm mẻ vào loạt này</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      className={`grid gap-4 sm:gap-5 ${
                        isIPhone ? 'grid-cols-1' : isIPad ? 'grid-cols-2' : 'grid-cols-3'
                      }`}
                    >
                      {grp.items.map(renderCard)}
                    </div>
                  </section>
                ))}
              </div>
            );
          }

          return (
            <div
              className={`grid gap-4 sm:gap-5 ${
                isIPhone ? 'grid-cols-1' : isIPad ? 'grid-cols-2' : 'grid-cols-3'
              }`}
            >
              {filtered.map(renderCard)}
            </div>
          );
        })()
      ) : (
        <div className="text-center py-16 bg-white rounded-3xl border border-slate-200 shadow-sm">
          {isTrashView ? (
            <>
              <Trash2 className="w-16 h-16 text-slate-300 mx-auto mb-3" />
              <h3 className="text-base font-bold text-slate-800 mb-1">
                Thùng rác đang trống
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto mb-4">
                Không có dự án nào trong thùng rác.
              </p>
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="bg-slate-800 hover:bg-slate-700 text-white font-bold px-5 py-2.5 rounded-2xl text-xs sm:text-sm shadow-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <span>Quay lại danh sách dự án</span>
              </button>
            </>
          ) : (
            <>
              <FlaskConical className="w-16 h-16 text-teal-500 mx-auto mb-3" />
              <h3 className="text-base font-bold text-slate-800 mb-1">
                {experiments.length === 0
                  ? 'Chưa có thí nghiệm nào'
                  : 'Không tìm thấy thí nghiệm phù hợp'}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto mb-4">
                {experiments.length === 0
                  ? 'Nhấn nút bên dưới để tạo thí nghiệm đầu tiên.'
                  : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái.'}
              </p>
              {experiments.length === 0 && (
                <button
                  onClick={onOpenNewModal}
                  className="bg-teal-600 hover:bg-teal-700 text-white font-bold px-5 py-2.5 rounded-2xl text-sm shadow-md inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Tạo Thí Nghiệm Đầu Tiên</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
        </div>
      )}
    </div>
  );
};


function ResearchGroups({ experiments, loadState, open, compare, target }) {
  const {openProjectOrganizerModal} = useExperiment();
  const groups = new Map();
  for (const exp of sortExperimentsStable(experiments)) {
    for (const [field, label] of [['series','Loạt khảo sát'], ['project','Dự án'], ['topic','Đề tài']]) {
      const name = exp[field + 'Name'];
      const id = exp[field + 'Id'];
      if (!id && !name) continue;
      const key = field + '/' + (id || name);
      if (!groups.has(key)) groups.set(key, {key, label, name:name || id, items:[]});
      groups.get(key).items.push(exp);
    }
  }
  const entries = [...groups.values()];
  const recent = target?.ids?.length && entries.find(group =>
    target.ids.every(id => group.items.some(exp => exp.id === id)));
  useEffect(() => {
    if (recent) document.getElementById('recent-group')?.scrollIntoView({block:'start'});
  }, [target, recent?.key]);
  return <div role="tabpanel" id="panel-dashboard-groups" className="grid min-w-0 gap-4">
    <button className="justify-self-start min-h-[44px] bg-teal-700 text-white rounded-xl px-4"
      onClick={()=>openProjectOrganizerModal({selectedIds:[]})}>Gom phản ứng đã làm</button>
    {!entries.length && <p>{loadState==='ready' ? 'Chọn các mẻ đã làm và nhập tên loạt khảo sát.' :
      loadState==='error' ? 'Chưa tải được nhóm. Hãy thử đồng bộ lại.' : 'Đang tải nhóm…'}</p>}
    {entries.map(group => <GroupMatrix key={group.key} group={group} recent={recent===group} open={open} compare={compare}/>)}
  </div>;
}

function recordedConditions(items) {
  const rows = new Map();
  for (const exp of items) {
    for (const reagent of exp.stoichiometry || []) {
      const name = reagent.name?.trim();
      if (!name) continue;
      const amounts = [];
      if (Number(reagent.eq) > 0) amounts.push(formatDecimal(reagent.eq) + ' Eq');
      if (reagent.actualMass) amounts.push(formatDecimal(reagent.actualMass) + ' ' + (exp.units?.mass || 'g'));
      if (reagent.actualVolume) amounts.push(formatDecimal(reagent.actualVolume) + ' mL');
      const concentration = reagent.concentration ?? reagent.concentrationPercent;
      if (concentration) amounts.push(formatDecimal(concentration) + ' ' + ({CM:'M',N:'N'}[reagent.concUnit] || '%'));
      if (!amounts.length) continue;
      if (!rows.has(name)) rows.set(name, new Map());
      const cells = rows.get(name);
      cells.set(exp.id, [...(cells.get(exp.id) || []), amounts.join(' · ')]);
    }
  }
  return [...rows].map(([name, cells]) => ({
    key:'chemical-' + name,
    label:name,
    getValue:column=>cells.get(column.id)?.join(' / '),
    isDifferent:new Set(items.map(exp=>cells.get(exp.id)?.join(' / '))).size>1
  }));
}

function GroupMatrix({group, recent, open, compare}) {
  const [expanded, setExpanded] = useState(false);
  useEffect(()=>{if (recent) setExpanded(true);},[recent]);
  const matrix = expanded ? buildRunComparisonMatrix(group.items) : null;
  return <section id={recent?'recent-group':undefined} className="min-w-0 scroll-mt-24 bg-white border rounded-2xl p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-xs text-slate-500">{group.label} · {group.items.length} mẻ</p>
        <h3 className="font-bold text-slate-900">{group.name}</h3>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <button aria-expanded={expanded} className="min-h-[44px] rounded-xl bg-teal-700 text-white px-3"
          onClick={()=>setExpanded(!expanded)}>{expanded?'Thu gọn ma trận':'Xem ma trận'}</button>
        <button className="min-h-[44px] rounded-xl bg-teal-50 text-teal-900 px-3"
          onClick={()=>compare(group.items.map(e=>e.id))}>So sánh nhóm</button>
      </div>
    </div>
    <div className="flex flex-wrap gap-2 my-2">
      {group.items.map(e=><button key={e.id} onClick={()=>open(e.id)}
        className="text-sm min-h-[44px] text-teal-800 border rounded-lg px-3">
        <strong>{e.code}</strong> {e.conditionLabel} {e.archived && '· Đã lưu trữ'}
      </button>)}
    </div>
    {matrix && <div className="overflow-x-auto">
      <table className="w-full text-sm text-left border-collapse">
        <thead><tr className="bg-slate-100">
          <th className="sticky left-0 bg-slate-100 p-2">Thông số</th>
          {matrix.columns.map(c=><th key={c.id} className="min-w-[130px] p-2">{c.code}</th>)}
        </tr></thead>
        <tbody>{[...recordedConditions(group.items), ...matrix.rows].map(row=>{
          const values=matrix.columns.map(c=>row.getValue(c));
          if (values.every(v=>v==null || v==='')) return null;
          return <tr key={row.key} className={row.isDifferent?'bg-teal-50 border-b':'border-b'}>
            <th className="sticky left-0 bg-white min-w-[115px] p-2">{row.label}</th>
            {values.map((v,i)=><td key={matrix.columns[i].id} className="p-2">{v ?? '—'}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}
