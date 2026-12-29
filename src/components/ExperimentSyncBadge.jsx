import React from 'react';
import { AlertTriangle, CheckCircle2, HardDrive, RefreshCw } from 'lucide-react';
import { getExperimentSyncStatus } from '../domain/labWorkbench.js';

/**
 * Per-experiment save/sync badge distinguishing:
 * - "Đã đồng bộ" (synced to cloud)
 * - "Đã lưu trên máy" (durable local draft pending cloud sync)
 * - "Cần xử lý xung đột" (actionable button opening SyncConflictDialog)
 */
export function ExperimentSyncBadge({
  experiment,
  isSavingNow = false,
  onOpenConflict,
  compact = false
}) {
  const status = getExperimentSyncStatus(experiment, { isSavingNow });

  if (status.code === 'conflict') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenConflict?.(experiment.id);
        }}
        title={status.detail || 'Chạm để đối chiếu và xử lý xung đột đồng bộ'}
        className="inline-flex items-center gap-1.5 bg-rose-100 hover:bg-rose-200 text-rose-900 border border-rose-300 px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer transition-colors min-h-[32px] whitespace-nowrap"
      >
        <AlertTriangle className="w-3.5 h-3.5 text-rose-700 flex-shrink-0" />
        <span>{compact ? status.shortLabel : status.label}</span>
      </button>
    );
  }

  if (status.code === 'local_saved') {
    return (
      <span
        title={status.detail}
        className="inline-flex items-center gap-1 bg-amber-100 text-amber-950 border border-amber-300 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      >
        <HardDrive className="w-3 h-3 text-amber-700 flex-shrink-0" />
        <span>{compact ? status.shortLabel : status.label}</span>
      </span>
    );
  }

  if (status.code === 'cached') {
    return (
      <span
        title={status.detail}
        className="inline-flex items-center gap-1 bg-teal-50 text-teal-900 border border-teal-200 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      >
        <RefreshCw className="w-3 h-3 text-teal-700 animate-spin flex-shrink-0" />
        <span>{compact ? status.shortLabel : status.label}</span>
      </span>
    );
  }

  return (
    <span
      title={status.detail}
      className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-900 border border-emerald-200 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
    >
      <CheckCircle2 className="w-3 h-3 text-emerald-700 flex-shrink-0" />
      <span>{compact ? status.shortLabel : status.label}</span>
    </span>
  );
}
