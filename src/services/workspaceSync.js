import { emptyTodayPlanState } from '../domain/labWorkbench.js';

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = (...parts) => JSON.stringify(parts);

// One conflict boundary per chemical, date + reaction, or ordering preference.
export function packWorkspace(library, plan) {
  const rows = {};
  for (const c of library) rows[keyOf('chemical',c.id)] = c;
  for (const field of ['byDate','excludedByDate']) {
    for (const [date,ids] of Object.entries(plan[field] || {})) {
      if (Array.isArray(ids)) for (const id of ids) rows[keyOf('day',date,id)] = field;
    }
  }
  for (const [field,fallback] of Object.entries(emptyTodayPlanState())) {
    if (!field.endsWith('Date') && !same(plan[field],fallback)) rows[keyOf('pref',field)] = plan[field];
  }
  return rows;
}

export function unpackWorkspace(rows) {
  const library = [], plan = emptyTodayPlanState();
  for (const [key,value] of Object.entries(rows)) {
    if (value == null) continue;
    const [type,id,experiment] = JSON.parse(key);
    if (type==='chemical' && value.id===id && value.name) library.push(value);
    else if (type==='day' && /^\d{4}-\d\d-\d\d$/.test(id) && ['byDate','excludedByDate'].includes(value))
      (plan[value][id] ||= []).push(experiment);
    else if (type==='pref' && Object.hasOwn(plan,id) && !id.endsWith('Date')) plan[id]=value;
    else throw Error('Invalid workspace entry');
  }
  return {library,plan};
}

export function changeRows(rows, next) {
  const result = {...rows,...next};
  for (const k of Object.keys(rows)) if (!Object.hasOwn(next,k)) result[k]=null;
  return result;
}

// A null value is a durable deletion. Missing means this device has never seen the entry.
export function reconcileWorkspace(base, local, remote, choice) {
  const rows = {...remote}, conflicts = [];
  for (const [k,value] of Object.entries(local)) {
    if (same(base[k],value) || same(remote[k],value)) continue;
    if (!Object.hasOwn(base,k) && remote[k]===null && value!==null) continue;
    if (!same(base[k],remote[k])) {
      if (choice==='cloud') continue;
      if (choice!=='local') {
        conflicts.push({key:k,local:value,cloud:remote[k]});
        continue;
      }
    }
    rows[k]=value;
  }
  return {rows,conflicts,changed:!same(rows,remote)};
}

const utf8 = new TextEncoder();
const encode = bytes => {
  let s='';
  for (let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
};
const decode = s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));

export async function deriveWorkspaceKey(uid,password) {
  const material = await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({
    name:'PBKDF2', hash:'SHA-256', iterations:600000, salt:utf8.encode('medchem:workspace:v1:'+uid)
  },material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}

export async function sealWorkspace(key,rows) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,utf8.encode(JSON.stringify(rows)));
  return {version:1,iv:encode(iv),data:encode(new Uint8Array(data))};
}

export async function openWorkspace(key,envelope) {
  if (envelope===null) return {};
  if (envelope?.version!==1) throw Error('Unknown workspace');
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(envelope.iv)},key,decode(envelope.data));
  const rows=JSON.parse(new TextDecoder().decode(data));
  unpackWorkspace(rows);
  return rows;
}
