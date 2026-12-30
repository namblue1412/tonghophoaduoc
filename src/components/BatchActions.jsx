import React, { useState } from 'react';
import { useExperiment } from '../context/ExperimentContext';
import { previewBulkTimerOperation } from '../domain/labWorkbench';
import { emptyAdvancedFilterState } from '../domain/synthesisScheme';
import { BatchReagentPrepModal } from './ChemicalLibraryModal';

const fields = {
  chemical:'Hóa chất', solvent:'Dung môi', catalyst:'Xúc tác',
  tempMin:'Từ °C', tempMax:'Đến °C', yieldMin:'Hiệu suất từ %', yieldMax:'Đến %',
  dateFrom:'Từ ngày', dateTo:'Đến ngày', hasTlc:'Có TLC', unpurifiedOnly:'Chưa tinh chế',
  missingHplcOnly:'Chưa có HPLC', optimalOnly:'Điều kiện tối ưu'
};
export function AdvancedFilters({value, change}) {
  return <details className="text-sm text-slate-700">
    <summary className="cursor-pointer py-3">Bộ lọc nâng cao ({Object.keys(fields).filter(k=>value[k]).length})</summary>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-2">
      {Object.entries(fields).map(([k,label]) => {
        const check = typeof value[k] === 'boolean';
        return <label key={k}>{label}
          <input className={check ? 'ml-2 size-5':'block border rounded-lg w-full p-2'} type={check?'checkbox':k.startsWith('date')?'date':'text'}
            checked={check ? value[k] : undefined} value={check ? undefined : value[k]}
            onChange={e=>change({...value,[k]:check?e.target.checked:e.target.value})}/>
        </label>;
      })}
      <button onClick={()=>change(emptyAdvancedFilterState())}>Xóa bộ lọc nâng cao</button>
    </div>
  </details>;
}

export function BatchActions({list,selectedIds:ids,select,compare,archive}) {
  const api = useExperiment();
  const [prep,setPrep] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const targets = list.filter(e=>ids.includes(e.id));
  const codes = targets.map(e=>e.code).join(', ');
  async function run(fn) {
    setBusy(true);
    try {
      const report = await fn();
      setMessage(Object.entries({saved:'Đã lưu',pending:'Chờ đồng bộ',blocked:'Bị chặn',failed:'Lỗi',skipped:'Bỏ qua'})
        .filter(([k])=>report[k]?.length).map(([k,label])=>label+' · '+report[k].map(item=>
          item.code ? item.code+' '+item.reason : targets.find(e=>e.id===item)?.code || item
        ).join(', ')).join(' / ') || 'Không có thay đổi');
    } catch(e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  function timer(action,label) {
    const {valid,skipped} = previewBulkTimerOperation(list,ids,action);
    const skip = skipped.map(s=>s.experiment.code+' '+s.reason).join(', ');
    if (!valid.length) return setMessage(skip);
    if (confirm(label+' · '+valid.map(e=>e.code).join(', ')+(skip?'\nBỏ qua '+skip:'')))
      run(()=>api.executeBulkTimerAction(valid.map(e=>e.id),{action}));
  }
  function update(key,label) {
    const value = prompt(label+' · '+codes)?.trim();
    if (!value) return;
    if (key==='checkpointMinutes' && !(Number.isFinite(+value) && +value>0)) return setMessage('Nhập số phút dương');
    run(()=>api.executeBulkBenchUpdate(ids,{[key]:value}));
  }
  return <div className="no-print rounded-2xl border bg-white p-3 text-sm">
    <fieldset disabled={busy} className="flex flex-wrap gap-2 items-center text-teal-900 [&_button]:rounded-xl [&_button]:px-3 [&_button]:min-h-[44px] [&_button]:bg-teal-50">
      <button onClick={()=>api.openReactionMatrixModal({mode:'blank'})}>+ Ma trận khảo sát</button>
      <button onClick={()=>api.setChemLibraryModalOpen(true)}>Thư viện hóa chất</button>
      <button onClick={()=>select(list.map(e=>e.id))}>Chọn tất cả ({list.length})</button>
      {ids.length>0 && <>
        <button onClick={()=>select([])}>Bỏ chọn ({ids.length})</button>
        {archive ? <button onClick={()=>run(()=>api.unarchiveExperiments(ids))}>Khôi phục</button> : <>
          <button onClick={()=>{api.addExperimentsToToday(ids);setMessage('Đã thêm vào hôm nay · '+codes)}}>+ Hôm nay</button>
          <button onClick={()=>{api.removeExperimentsFromToday(ids);setMessage('Đã bỏ khỏi hôm nay · '+codes)}}>Bỏ khỏi hôm nay</button>
          <button onClick={()=>api.openProjectOrganizerModal({selectedIds:ids})}>Gom dự án / loạt</button>
          <button onClick={()=>api.openSharedTlcModal({selectedIds:ids})}>TLC chung</button>
          <button onClick={()=>compare(ids)}>So sánh / Báo cáo</button>
          <button onClick={()=>setPrep(true)}>Tổng hóa chất</button>
          {Object.entries({start:'Bắt đầu',pause:'Tạm dừng',stop:'Dừng'}).map(([k,v])=><button key={k} onClick={()=>timer(k,v)}>{v}</button>)}
          {Object.entries({temperature:'Nhiệt độ',stirringSpeed:'Tốc độ khuấy',quickNoteText:'Ghi chú',checkpointMinutes:'Hẹn TLC sau (phút)'}).map(([k,v])=><button key={k} onClick={()=>update(k,v)}>{v}</button>)}
          <button onClick={()=>confirm('Lưu trữ '+codes+'?') && run(()=>api.archiveExperiments(ids))}>Lưu trữ</button>
        </>}
      </>}
    </fieldset>
    <div role="status" className="text-slate-700">{busy?'Đang lưu…':message}</div>
    {prep && <BatchReagentPrepModal isOpen targetExperiments={targets} onClose={()=>setPrep(false)}/>}
  </div>;
}
