import {useMemo, useSyncExternalStore} from 'react';
import {isDemoBackend, workspaceRequest, watchWorkspace} from '../services/firebase';
import {getWorkspaceKey} from '../services/workspaceKey.js';
import {readChemicalLibrary,writeChemicalLibrary} from '../domain/chemicalLibrary.js';
import {readTodayPlanState,writeTodayPlanState} from '../domain/labWorkbench.js';
import {packWorkspace,unpackWorkspace,changeRows,reconcileWorkspace,sealWorkspace,openWorkspace} from '../services/workspaceSync.js';

function createWorkspace(uid) {
  const storageKey='medchem_workspace_v1:'+uid;
  let base={}, rows=packWorkspace(readChemicalLibrary(uid),readTodayPlanState(uid));
  let storageError=false;
  function restore() {
    try {
      const saved=JSON.parse(localStorage.getItem(storageKey));
      if (saved) {
        unpackWorkspace(saved.rows);
        base=saved.base;
        rows=saved.rows;
      }
    } catch {storageError=true;}
  }
  if (uid && !isDemoBackend) restore();
  let state={...unpackWorkspace(rows),status:'',conflicts:[]};
  let notify, timer, busy=false, conflictTag, cachedTag, cachedRemote, currentIv, observedIv;
  const publish=(status,conflicts=[])=>{
    state={...state,status:storageError?'Không lưu được bản cục bộ. Kiểm tra dung lượng máy.':status,conflicts};
    notify?.();
  };
  function persist() {
    const view=unpackWorkspace(rows);
    state={...state,...view};
    if (!isDemoBackend) {
      try {
        localStorage.setItem(storageKey,JSON.stringify({base,rows}));
        storageError=false;
      } catch {storageError=true;}
    }
    writeTodayPlanState(uid,view.plan);
    writeChemicalLibrary(uid,view.library);
  }
  function schedule(delay=300) {
    clearTimeout(timer);
    if (notify && !isDemoBackend) timer=setTimeout(()=>sync(),delay);
  }
  function update(field,updater) {
    if (!uid || !notify) return;
    const view={...state,[field]:updater(state[field])};
    rows=changeRows(rows,packWorkspace(view.library,view.plan));
    persist();
    publish(isDemoBackend?'':'Đang chờ đồng bộ');
    schedule();
  }
  async function sync(choice) {
    if (!notify || busy || isDemoBackend) return;
    busy=true;
    const initial=rows;
    try {
      const key=await getWorkspaceKey(uid);
      if (!notify) return;
      if (!key) return publish('Đăng xuất rồi đăng nhập lại một lần để bật đồng bộ trên thiết bị này.');
      const {etag,value}=await workspaceRequest(uid);
      if (!notify) return;
      if (!etag) throw Error('Missing ETag');
      currentIv=value?.iv || null;
      if (etag===cachedTag && rows===base && !storageError) {
        if (state.status!=='Đã đồng bộ') publish('Đã đồng bộ');
        return;
      }
      if (value===null && Object.keys(base).length) throw Error('Missing cloud workspace');
      let remote;
      try {
        remote=etag===cachedTag ? cachedRemote : await openWorkspace(key,value);
      } catch {
        return publish('Không mở được bản mã hóa. Kiểm tra tài khoản và mật khẩu. Đã giữ nguyên bản trên máy.');
      }
      if (!notify || initial!==rows) return;
      cachedTag=etag;
      cachedRemote=remote;
      const result=reconcileWorkspace(base,rows,remote,etag===conflictTag?choice:null);
      if (result.conflicts.length) {
        conflictTag=etag;
        return publish('Có thay đổi trên hai thiết bị',result.conflicts);
      }
      if (result.changed) {
        const encrypted=await sealWorkspace(key,result.rows);
        if (!notify || initial!==rows) return;
        if (!await workspaceRequest(uid,encrypted,etag)) {
          cachedTag=null;
          schedule(500);
          return;
        }
        currentIv=encrypted.iv;
        cachedTag=null;
      }
      if (!notify) return;
      const baseChanged=JSON.stringify(base)!==JSON.stringify(result.rows);
      base=result.rows;
      if (initial!==rows) {
        // Edits made while PUT was in flight take precedence only for the touched entries.
        const pending=rows;
        rows={...base};
        for (const k of Object.keys(pending)) {
          if (JSON.stringify(initial[k])!==JSON.stringify(pending[k])) rows[k]=pending[k];
        }
        persist();
        publish('Đang chờ đồng bộ');
        return;
      }
      const dirty=JSON.stringify(rows)!==JSON.stringify(base) || storageError;
      rows=base;
      if (dirty || baseChanged || result.changed) persist();
      publish('Đã đồng bộ');
    } catch {
      if (notify) publish('Chưa đồng bộ được. Đang giữ bản trên máy và sẽ thử lại.');
    } finally {
      busy=false;
      if (rows!==base && initial!==rows) schedule();
    }
  }
  function subscribe(listener) {
    notify=listener;
    if (!uid || isDemoBackend) return ()=>{notify=null;};
    const wake=()=>{if (!document.hidden) schedule(0);};
    const otherTab=event=>{
      if (event.key!==storageKey || !event.newValue || storageError) return;
      restore();
      state={...state,...unpackWorkspace(rows)};
      publish('Đang chờ đồng bộ');
      schedule();
    };
    const unwatch=watchWorkspace(uid,iv=>{
      observedIv=iv;
      if (observedIv!==currentIv) wake();
    },()=>{ observedIv=undefined; });
    let ticks=0;
    const interval=setInterval(()=>{
      if (++ticks%10===0 || observedIv===undefined || observedIv!==currentIv || state.status!=='Đã đồng bộ') wake();
    },12000);
    window.addEventListener('focus',wake);
    window.addEventListener('online',wake);
    window.addEventListener('storage',otherTab);
    document.addEventListener('visibilitychange',wake);
    wake();
    return ()=>{
      notify=null;
      clearTimeout(timer);
      clearInterval(interval);
      unwatch();
      window.removeEventListener('focus',wake);
      window.removeEventListener('online',wake);
      window.removeEventListener('storage',otherTab);
      document.removeEventListener('visibilitychange',wake);
    };
  }
  return {subscribe,snapshot:()=>state,sync,changePlan:fn=>update('plan',fn),changeLibrary:fn=>update('library',fn)};
}

export function useLabWorkspace(uid) {
  const store=useMemo(()=>createWorkspace(uid),[uid]);
  const state=useSyncExternalStore(store.subscribe,store.snapshot);
  return {...state,...store};
}
