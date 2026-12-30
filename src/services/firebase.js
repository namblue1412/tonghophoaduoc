import { createCloudSync, normalizeCloudRecord } from './cloudSync.js';
import { cloudDrafts } from './cloudDrafts.js';
import { createSessionIdentity } from './sessionIdentity.js';
import { subscribeWithReadFallback } from './realtimeReadFallback.js';
import { initializeApp, getApps } from 'firebase/app';
import { getDatabase, ref, set, get, onValue, runTransaction, goOffline, goOnline } from 'firebase/database';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from 'firebase/auth';

// Check if valid Firebase credentials are provided in environment
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'tonghophoad.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://tonghophoad-default-rtdb.asia-southeast1.firebasedatabase.app/',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'tonghophoad',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

// Check if Firebase Realtime Database is configured
export const isFirebaseConfigured = () => {
  return Boolean(
    (firebaseConfig.databaseURL && firebaseConfig.databaseURL.trim() !== '') ||
    (firebaseConfig.apiKey && firebaseConfig.apiKey.trim() !== '')
  );
};

let app = null;
let database = null;
let storage = null;
let auth = null;

if (isFirebaseConfigured()) {
  try {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
    if (firebaseConfig.databaseURL || firebaseConfig.projectId) {
      database = getDatabase(app);
    }
    if (firebaseConfig.storageBucket && firebaseConfig.apiKey) {
      try {
        storage = getStorage(app);
      } catch (err) {
        storage = null;
      }
    }
    if (firebaseConfig.apiKey) {
      try {
        auth = getAuth(app);
      } catch (err) {
        auth = null;
      }
    }
    console.log('🧪 [MedChem ELN] Connected to Firebase Realtime Database:', firebaseConfig.databaseURL);
  } catch (error) {
    console.warn('⚠️ [MedChem ELN] Firebase init fallback to LocalStorage mode:', error);
    database = null;
    storage = null;
    auth = null;
  }
} else {
  console.info('ℹ️ [MedChem ELN] Running in LocalStorage Dual-Mode.');
}

const PERMANENT_PURGED_IDS = new Set([
  'EXP-2025-COU-01',
  'EXP-202609-3251',
  'EXP-202609-9989'
]);

export const isDeletedRecord = (item) => {
  if (!item || !item.id) return true;
  if (item._deleted === true || item.creatorId === '__DELETED__') return true;
  if (PERMANENT_PURGED_IDS.has(item.id)) return true;
  return false;
};

/**
 * Upload an image file:
 * - If Firebase Storage is available -> uploads to storage and returns downloadURL.
 * - Fallback -> converts file to optimized compressed Base64 data URL for fast cloud storage.
 */
export const uploadImage = async (file, pathFolder = 'tlc_images') => {
  if (!file) return null;
  if (typeof file === 'string') return file;

  // Try Firebase Storage first if configured
  if (storage) {
    try {
      const fileName = `${Date.now()}_${(file.name || 'tlc.jpg').replace(/[^a-zA-Z0-9.]/g, '_')}`;
      const fileRef = storageRef(storage, `${pathFolder}/${fileName}`);
      const snapshot = await uploadBytes(fileRef, file);
      const downloadUrl = await getDownloadURL(snapshot.ref);
      return downloadUrl;
    } catch (err) {
      console.warn('Storage upload error, falling back to Base64:', err);
    }
  }

  // Fallback: Compress and convert to Base64 Data URL
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const rawDataUrl = e.target.result;
      const img = new Image();
      img.onload = () => {
        try {
          // Resize image to max 960px dimension to keep Firebase RTDB fast and reliable
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 960;
          const MAX_HEIGHT = 960;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height = Math.round((height * MAX_WIDTH) / width);
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width = Math.round((width * MAX_HEIGHT) / height);
              height = MAX_HEIGHT;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);

          // Quality 0.78 JPEG for sharp lab TLC spots & compact payload (~65KB per photo)
          const compressedBase64 = canvas.toDataURL('image/jpeg', 0.78);
          resolve(compressedBase64);
        } catch (canvasErr) {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
};

/**
 * Clean undefined values recursively so Firebase RTDB set() never throws
 */
const sanitizeForFirebase = (obj) => {
  return JSON.parse(JSON.stringify(obj));
};

/**
 * Authentication Helpers
 */
export const isAuthAvailable = () => Boolean(auth && firebaseConfig.apiKey);

export const firebaseSignUp = async (email, password, displayName) => {
  if (!auth) throw new Error('Firebase Auth chưa được khởi tạo (thiếu API Key)');
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (displayName && cred.user) {
    await updateProfile(cred.user, { displayName });
  }
  return cred.user;
};

export const firebaseSignIn = async (email, password) => {
  if (!auth) throw new Error('Firebase Auth chưa được khởi tạo (thiếu API Key)');
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
};

export const firebaseSignOut = async () => {
  if (!auth) return;
  await signOut(auth);
};

export const subscribeFirebaseAuthState = (onUserChanged) => {
  if (!auth) {
    onUserChanged(null);
    return () => {};
  }
  return onAuthStateChanged(auth, onUserChanged);
};

/**
 * SHA-256 Salted Password Hasher for Lab Accounts
 */
export const hashPassword = async (password) => {
  const salted = `${String(password || '')}_medchem_lab_salt_2025`;
  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(salted);
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      // Fallback below
    }
  }
  // Fast deterministic hash fallback if subtle is unavailable
  let hash1 = 5381;
  let hash2 = 52711;
  for (let i = 0; i < salted.length; i++) {
    const char = salted.charCodeAt(i);
    hash1 = (hash1 * 33) ^ char;
    hash2 = (hash2 * 33) ^ char;
  }
  return (hash1 >>> 0).toString(16) + (hash2 >>> 0).toString(16);
};

const buildRestUrl = async (path) => {
  const cleanPath = String(path || '').replace(/^\/+|\/+$/g, '');
  const url = new URL(`${cleanPath}.json`, firebaseConfig.databaseURL.replace(/\/?$/, '/'));
  if (isAuthAvailable()) {
    if (!auth.currentUser) throw new Error('Phiên đăng nhập đã kết thúc.');
    url.searchParams.set('auth', await auth.currentUser.getIdToken());
  }
  return url;
};

const restRead = async (path, timeoutMs = 12000) => {
  const url = await buildRestUrl(path);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: 'GET', credentials: 'omit', cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Không đọc được Firebase (HTTP ${response.status}).`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
};

const restPut = async (path, payload, timeoutMs = 12000, extraHeaders = {}) => {
  const url = await buildRestUrl(path);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify(payload),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
};

const withSocketTimeout = (promise, ms = 6000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('Kết nối WebSocket Firebase phản hồi chậm; chuyển sang đồng bộ HTTPS.');
      err.code = 'SOCKET_TIMEOUT';
      reject(err);
    }, ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });

const restTransaction = async (id, updater, maxAttempts = 4) => {
  const path = `experiments/${id}`;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const url = await buildRestUrl(path);
    const getCtrl = new AbortController();
    const getTimer = setTimeout(() => getCtrl.abort(), 10000);
    let current, etag;
    try {
      const getResp = await fetch(url, {
        method: 'GET',
        headers: { 'X-Firebase-ETag': 'true' },
        credentials: 'omit',
        cache: 'no-store',
        signal: getCtrl.signal
      });
      if (!getResp.ok) throw new Error(`Không đọc được Firebase (HTTP ${getResp.status}).`);
      etag = getResp.headers.get('etag');
      current = await getResp.json();
    } finally {
      clearTimeout(getTimer);
    }

    const next = updater(current);
    if (next === undefined) throw new Error('Dữ liệu đã đổi; vui lòng thử lại.');
    if (JSON.stringify(next) === JSON.stringify(current)) return current;

    const putResp = await restPut(path, next, 12000, etag ? { 'If-Match': etag } : {});
    if (putResp.status === 412) continue;
    if (!putResp.ok) throw new Error(`Không ghi được Firebase (HTTP ${putResp.status}).`);
    return await putResp.json();
  }
  throw new Error('Dữ liệu đang được cập nhật liên tục; vui lòng thử lại.');
};

/**
 * Save / Update a Lab Student Account in Firebase Realtime Database and LocalStorage
 */
export const saveLabAccount = async (account) => {
  if (!account || !account.uid) return;

  // 1. Save to LocalStorage
  try {
    const existing = JSON.parse(localStorage.getItem('medchem_lab_students') || '[]');
    const filtered = existing.filter((s) => s.uid !== account.uid && s.email?.toLowerCase() !== account.email?.toLowerCase());
    filtered.push(account);
    localStorage.setItem('medchem_lab_students', JSON.stringify(filtered));
  } catch (e) {
    console.error('LocalStorage account save error:', e);
  }

  // 2. Save to Firebase Realtime Database (with HTTPS REST fallback if WebSocket stalls)
  if (database) {
    const safeKey = account.uid.replace(/[^a-zA-Z0-9_-]/g, '_');
    const payload = { ...account, updatedAt: new Date().toISOString() };
    try {
      await withSocketTimeout(set(ref(database, `lab_accounts/${safeKey}`), payload), 5000);
    } catch (err) {
      try {
        await restPut(`lab_accounts/${safeKey}`, payload, 8000);
      } catch (restErr) {
        console.warn('Firebase account save error:', restErr);
      }
    }
  }
};

/**
 * Find Lab Student Account by Email, Student ID (MSSV), or Display Name
 * Queries Firebase Cloud first so Web and Phone always resolve the same canonical UID.
 */
export const findLabAccount = async (identifier) => {
  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) return null;

  const matchAccount = (list) =>
    (list || []).find((s) =>
      (s?.email && s.email.toLowerCase() === cleanId) ||
      (s?.studentId && s.studentId.trim().toLowerCase() === cleanId) ||
      (s?.displayName && s.displayName.trim().toLowerCase() === cleanId)
    );

  // 1. Query Firebase Realtime Database first for canonical cross-device UID
  if (database && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      let val = null;
      try {
        const snapshot = await withSocketTimeout(get(ref(database, 'lab_accounts')), 4500);
        if (snapshot.exists()) val = snapshot.val();
      } catch (sockErr) {
        val = await restRead('lab_accounts', 7000);
      }
      if (val && typeof val === 'object') {
        const cloudAccounts = Object.values(val).filter(Boolean);
        try {
          const localExisting = JSON.parse(localStorage.getItem('medchem_lab_students') || '[]');
          const mergedByUid = new Map();
          for (const acc of localExisting) if (acc?.uid) mergedByUid.set(acc.uid, acc);
          for (const acc of cloudAccounts) if (acc?.uid) mergedByUid.set(acc.uid, acc);
          localStorage.setItem('medchem_lab_students', JSON.stringify([...mergedByUid.values()]));
        } catch {}
        const cloudMatch = matchAccount(cloudAccounts);
        if (cloudMatch) return cloudMatch;
      }
    } catch (err) {
      console.warn('Firebase account lookup error:', err);
    }
  }

  // 2. Fallback to LocalStorage when offline or not yet on cloud
  let localStudents = [];
  try {
    localStudents = JSON.parse(localStorage.getItem('medchem_lab_students') || '[]');
  } catch (e) {
    localStudents = [];
  }

  return matchAccount(localStudents) || null;
};


export const isDemoBackend = false;
const requireDatabase = () => { if (!database) throw new Error('Firebase chưa được cấu hình.'); return database; };
let activeSocketOps = 0;
let activeSubRefresh = null;
const driver = {
  async read(id) {
    try {
      return (await withSocketTimeout(get(ref(requireDatabase(), 'experiments/' + id)), 5000)).val();
    } catch (error) {
      if (error?.code === 'SOCKET_TIMEOUT') return await restRead(`experiments/${id}`);
      throw error;
    }
  },
  async readAll() {
    try {
      return Object.values((await restRead('experiments')) || {});
    } catch {
      return Object.values((await get(ref(requireDatabase(), 'experiments'))).val() || {});
    }
  },
  async refresh() {
    if (activeSubRefresh) {
      const refreshed = await activeSubRefresh();
      if (Array.isArray(refreshed)) return refreshed;
    }
    return await driver.readAll();
  },
  subscribe(callback, onError) {
    if (!database) { onError?.(new Error('Firebase chưa được cấu hình.')); return () => {}; }
    const stop = subscribeWithReadFallback({
      subscribe: (next, fail) => onValue(ref(database, 'experiments'), (snapshot) => next(Object.values(snapshot.val() || {})), fail),
      read: async () => Object.values((await restRead('experiments')) || {}),
      callback,
      onError
    });
    activeSubRefresh = stop.refresh || null;
    return () => {
      if (activeSubRefresh === stop.refresh) activeSubRefresh = null;
      stop();
    };
  },
  async transaction(id, updater) {
    const db = requireDatabase();
    const location = ref(db, 'experiments/' + id);
    activeSocketOps += 1;
    try {
      const initial = (await withSocketTimeout(get(location), 5500)).val();
      let first = true;
      let failure;
      const result = await withSocketTimeout(
        runTransaction(location, (current) => {
          failure = undefined;
          // Use fresh `initial` if Firebase SDK passes an empty or older local cache guess on invocation #1.
          const useInitial =
            first &&
            initial != null &&
            (current == null || (Number(initial?.revision) || 0) > (Number(current?.revision) || 0));
          const input = useInitial ? initial : current;
          first = false;
          try { return updater(input); } catch (error) { failure = error; return undefined; }
        }, { applyLocally: false }),
        7000
      );
      if (!result.committed) throw failure || new Error('Dữ liệu đã đổi; vui lòng thử lại.');
      return result.snapshot.val();
    } catch (error) {
      if (error?.code === 'SOCKET_TIMEOUT') {
        const committed = await restTransaction(id, updater);
        if (activeSocketOps <= 1) {
          try { goOffline(db); setTimeout(() => { try { goOnline(db); } catch {} }, 60); } catch {}
        }
        return committed;
      }
      throw error;
    } finally {
      activeSocketOps = Math.max(0, activeSocketOps - 1);
    }
  }
};
const TAB_CLIENT_ID = (() => {
  if (typeof sessionStorage !== 'undefined') {
    try {
      let id = sessionStorage.getItem('medchem_tab_client_id');
      if (!id) {
        id = `tab_${crypto.randomUUID()}`;
        sessionStorage.setItem('medchem_tab_client_id', id);
      }
      return id;
    } catch {}
  }
  return `mem_${crypto.randomUUID()}`;
})();
const identity = createSessionIdentity({ authConfigured: isAuthAvailable, authUser: () => auth?.currentUser });
export const setBackendSessionUser = (user) => identity.setLabUser(user);
const cloudSync = createCloudSync({
  driver,
  drafts: cloudDrafts,
  getUser: () => identity.current(),
  clientId: TAB_CLIENT_ID,
  saveDebounceMs: 180
});
export const saveExperimentData = (experiment, options) => cloudSync.save(experiment, options);
export const loadExperimentsData = (callback, uid, onError) => cloudSync.subscribe(callback, uid, onError);
export const deleteExperimentData = (id) => cloudSync.purge([id]);
export const permanentlyDeleteExperimentsBatch = (ids = []) => cloudSync.purge([...new Set(ids)]);
export const refreshDemoData = () => cloudSync.notify();
export const retryDemoDrafts = () => cloudSync.retry();
export const syncNowCloudData = () => cloudSync.pull();
export const getDemoConflict = (id) => cloudSync.conflict(id);
export const resolveDemoConflict = (snapshot, choice) => cloudSync.resolve(snapshot, choice);
export async function readExperimentById(id) {
  const user = identity.current();
  if (!user?.uid || !id) return null;
  const raw = await driver.read(id);
  if (!raw || raw._deleted) return null;
  const normalized = normalizeCloudRecord(raw, user);
  return normalized?.creatorId === user.uid ? normalized : null;
}
export async function importDemoExperiments(items, user) {
  try {
    if (identity.current()?.uid !== user.uid || items.some((item) => item.creatorId !== user.uid)) throw new Error('Tài khoản đã đổi hoặc không có quyền nhập.');
    const location = ref(requireDatabase(), 'experiments');
    await get(location); let failure;
    const result = await runTransaction(location, (current) => {
      if (identity.current()?.uid !== user.uid) { failure = new Error('Tài khoản đã đổi.'); return undefined; }
      const next = { ...(current || {}) };
      for (const item of items) {
        if (next[item.id]) { failure = new Error('ID đã tồn tại; không ghi đè dữ liệu cũ.'); return undefined; }
        next[item.id] = sanitizeForFirebase({ ...normalizeCloudRecord(item, user), revision: 1 });
      }
      return next;
    }, { applyLocally: false });
    if (!result.committed) throw failure || new Error('Chưa nhập được JSON.');
    return { success: true, count: items.length, mode: 'firebase' };
  } catch (error) { return { success: false, error }; }
}
if (typeof window !== 'undefined') window.addEventListener('online', () => void cloudSync.pull());

export async function prepareTlcDownloadImages(images) {
  const localImages = {};
  for (const [key, url] of Object.entries(images || {})) {
    if (!url || url.startsWith('data:image/')) { localImages[key] = url; continue; }
    if (!/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//.test(url)) throw new Error('Chỉ tải ảnh từ Firebase Storage.');
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) throw new Error('Không tải được ảnh từ Storage.');
    const blob = await response.blob();
    if (!blob.type.startsWith('image/') || blob.size > 30 * 1024 * 1024) throw new Error('Ảnh không hợp lệ hoặc lớn hơn 30 MB.');
    localImages[key] = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
  }
  return localImages;
}

// Separate from experiments and account profiles. A failed conditional PUT must reread first.
export async function workspaceRequest(uid,envelope,etag) {
  if (identity.current()?.uid!==uid || /[.#$\[\]\/]/.test(uid)) throw Error('Invalid session');
  const path='lab_workspaces/'+uid;
  if (envelope) {
    if (!etag) throw Error('Missing ETag');
    const res=await restPut(path,envelope,12000,{'If-Match':etag});
    if (res.status===412) return false;
    if (!res.ok) throw Error('Workspace write '+res.status);
    return true;
  }
  const res=await fetch(await buildRestUrl(path),{
    cache:'no-store',credentials:'omit',headers:{'X-Firebase-ETag':'true'},
    signal:AbortSignal.timeout(12000)
  });
  if (!res.ok) throw Error('Workspace read '+res.status);
  return {etag:res.headers.get('etag'),value:await res.json()};
}

// Listen only to the small version marker, not to the whole encrypted library.
export function watchWorkspace(uid,onChange,onError) {
  if (!database || identity.current()?.uid!==uid || /[.#$\[\]\/]/.test(uid)) return ()=>{};
  return onValue(ref(database,'lab_workspaces/'+uid+'/iv'),snapshot=>onChange(snapshot.val()),onError);
}
