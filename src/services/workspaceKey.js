import { deriveWorkspaceKey } from './workspaceSync.js';

// Keep a non-exportable CryptoKey for the signed-in browser. Never store the password.
const session = new Map();
async function access(uid, mode, key) {
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('medchem-workspace-keys',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('keys');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('keys',mode==='get'?'readonly':'readwrite');
      const store=tx.objectStore('keys');
      const req=mode==='put'?store.put(key,uid):store[mode](uid);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally { db.close(); }
}

export async function rememberWorkspaceKey(uid,password) {
  try {
    const key=await deriveWorkspaceKey(uid,password);
    session.set(uid,key);
    await access(uid,'put',key);
  } catch { /* Missing browser storage must not block the existing login. */ }
}
export async function forgetWorkspaceKey(uid) {
  session.delete(uid);
  if (uid) await access(uid,'delete').catch(()=>{});
}
export async function getWorkspaceKey(uid) {
  return session.get(uid) || await access(uid,'get').catch(()=>null);
}
