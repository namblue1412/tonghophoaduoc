import React, { useState } from 'react';
import { retryDemoDrafts } from '../services/firebase';
import { SyncConflictDialog } from './SyncConflictDialog';
import { useExperiment } from '../context/ExperimentContext';
import { useAuth } from '../context/AuthContext';

export function DemoControls() {
  const { currentUser, linkLegacyOwner } = useAuth();
  const {
    syncError,
    allExperiments,
    clearSyncError,
    exportAllToJson,
    legacyOwners = [],
    dataLoadState,
    dataLoadError,
    retryDataLoad,
    syncNow,
    conflictTargetId,
    closeConflictDialog
  } = useExperiment();
  const [dialogId, setDialogId] = useState(null);
  const dismissedRef = React.useRef(new Set());
  const conflicts = allExperiments.filter((e) => e.demoConflict);
  React.useEffect(() => {
    delete document.documentElement.dataset.labDark;
    localStorage.removeItem('medchem_demo_dark');
    sessionStorage.removeItem('medchem_demo_offline');
  }, []);
  React.useEffect(() => {
    if (conflictTargetId) {
      dismissedRef.current.delete(conflictTargetId);
      setDialogId(conflictTargetId);
    }
  }, [conflictTargetId]);
  React.useEffect(() => {
    const activeIds = new Set(conflicts.map((e) => e.id));
    for (const id of [...dismissedRef.current]) {
      if (!activeIds.has(id)) dismissedRef.current.delete(id);
    }
    const nextConflict = conflicts.find((e) => !dismissedRef.current.has(e.id));
    if (nextConflict) setDialogId((prev) => prev || nextConflict.id);
  }, [conflicts.map((e) => e.id).join('|'), currentUser?.uid]);
  const dialogExperiment = conflicts.find((e) => e.id === dialogId);
  return <>
    {dataLoadState === 'loading' && <div role="status" className="no-print mx-4 my-2 rounded-lg border border-slate-300 bg-white p-3">Đang tải danh sách thí nghiệm từ cloud…</div>}
    {dataLoadState === 'error' && <div role="alert" className="no-print mx-4 my-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">{dataLoadError}<button className="ml-3 underline min-h-[44px]" onClick={retryDataLoad}>Thử tải lại dữ liệu</button></div>}
    {legacyOwners.length > 0 && <section className="no-print mx-4 my-2 rounded-lg border border-slate-300 bg-white p-4 space-y-2"><h2 className="font-bold">Hồ sơ thí nghiệm từ tài khoản cũ</h2><p>Các hồ sơ sau có cùng tên nghiên cứu viên nhưng khác tài khoản. Chỉ chọn hồ sơ bạn sở hữu. Liên kết chỉ lưu trên trình duyệt này, không sửa dữ liệu Firebase.</p>{legacyOwners.map((owner) => <div key={owner.id} className="border-t pt-2"><p>{owner.email || 'Chưa có email'} · {owner.codes.join(', ')}</p><button className="border rounded-lg p-3 mt-2" onClick={() => linkLegacyOwner(owner.id)}>Đây là hồ sơ cũ của tôi — hiển thị kết quả</button></div>)}</section>}
    {syncError && !conflicts.length && <div role="alert" className="no-print mx-4 my-2 rounded-lg bg-rose-50 border border-rose-200 p-3 text-rose-800">{syncError}<button className="ml-3 underline" onClick={() => void (syncNow ? syncNow() : retryDemoDrafts())}>Thử đồng bộ lại</button></div>}
    {conflicts.length > 0 && !dialogExperiment && <div className="no-print mx-4 my-2 rounded-lg border border-rose-200 p-3 text-rose-800"><p>Có dữ liệu cần đối chiếu trước khi đồng bộ.</p><button onClick={exportAllToJson}>Xuất bản nháp</button>{conflicts.map((e) => <button className="ml-3 underline" key={e.id} onClick={() => { dismissedRef.current.delete(e.id); setDialogId(e.id); }}>Xử lý xung đột {e.code}</button>)}</div>}
    {dialogExperiment && <SyncConflictDialog key={dialogExperiment.id} experiment={dialogExperiment} onClose={() => { dismissedRef.current.add(dialogExperiment.id); setDialogId(null); closeConflictDialog?.(); }} onResolved={() => { dismissedRef.current.delete(dialogExperiment.id); clearSyncError(); setDialogId(null); closeConflictDialog?.(); }} />}
  </>;
}
