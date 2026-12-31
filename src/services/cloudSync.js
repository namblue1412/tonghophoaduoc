import { mergePlates, requireFullRecord, protectCollections } from '../domain/protectRecords.js';
import { changedFields, deriveExperiment, mergePatch, asArray, canonicalValue, canonicalString, canonicalEqual } from '../domain/experiment.js';

const clean = (value) =>
  JSON.parse(
    JSON.stringify(value, (key, child) =>
      ['demoPending', 'demoConflict', '_summaryOnly', '_cachedTlcCount', '_cachedFractionTlcCount'].includes(key)
        ? undefined
        : child
    )
  );
const isTransientNetworkError = (error) =>
  /network|disconnected|unavailable|offline|failed to fetch|load failed|networkerror|aborted|timeout|timed out/i.test(
    `${error?.code || ''} ${error?.name || ''} ${error?.message || ''}`
  );
export function assertCompatible(base, current, patch, path = '') {
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) assertCompatible(base?.[key], current?.[key], value, `${path}${key}.`);
    else if (!canonicalEqual(base?.[key], current?.[key]) && !canonicalEqual(value, current?.[key])) throw new Error(`Xung đột tại ${path}${key}. Bản nháp được giữ trên máy.`);
  }
}
function assertPatchCompatible(base, current, patch, expectedAfter, path = '') {
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      assertPatchCompatible(base?.[key], current?.[key], value, expectedAfter?.[key], `${path}${key}.`);
    } else if (
      !canonicalEqual(base?.[key], current?.[key]) &&
      !canonicalEqual(value, current?.[key]) &&
      !(expectedAfter && canonicalEqual(expectedAfter?.[key], current?.[key]))
    ) {
      throw new Error(`Xung đột tại ${path}${key}. Bản nháp được giữ trên máy.`);
    }
  }
}
export function normalizeCloudRecord(raw, user) {
  if (!raw) return raw;
  const list = asArray;
  const group = raw.columnAndYield || {};
  const ownerEmail = typeof raw.creatorEmail === 'string' ? raw.creatorEmail.trim().toLowerCase() : '';
  const accountEmail = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
  const linkedLegacyOwner = user?.isLocal && user.legacyOwnerIds?.includes(raw.creatorId) && String(raw.researcher || '').trim().toLowerCase() === String(user.displayName || '').trim().toLowerCase();
  const normalized = {
    ...raw,
    // Main historically matched either UID or owner email. A changed UID must not
    // hide older records of the same signed-in email. This only normalizes the view.
    creatorId: user?.uid && ((ownerEmail && accountEmail && ownerEmail === accountEmail) || linkedLegacyOwner) ? user.uid : raw.creatorId,
    tlcTimeline: list(raw.tlcTimeline).map((p) => ({ ...p, spots: list(p.spots), images: p.images || { uv254: p.imageUrl || null } })),
    samples: list(raw.samples).map((s) => ({
      ...s,
      lineage: {
        ...(s.lineage || {}),
        fractionNumbers: list(s.lineage?.fractionNumbers).map(Number).filter(Number.isFinite)
      }
    })),
    reportProducts: list(raw.reportProducts).map((p) => ({ ...p, plates: list(p.plates).map((t) => ({ ...t, images: t.images || {} })) })),
    columnAndYield: { ...group, fractionGroups: list(group.fractionGroups).map((g, i) => ({ ...g, id: g.id || `group-${i}`, fractionNumbers: list(g.fractionNumbers).map(Number) })) }
  };
  return deriveExperiment(normalized);
}

// Injected driver and draft store make the complete cloud flow testable without a Firebase connection.
export function createCloudSync({ driver, drafts, getUser, online = () => navigator.onLine, draftReadTimeoutMs = 3000, loadTimeoutMs = 20000, clientId = null, saveDebounceMs = 0 }) {
  const listeners = new Set();
  const queues = new Map();
  const draining = new Set();
  let cloud = [], retrying, sequence = 0;
  const uid = () => { const user = getUser(); if (!user?.uid) throw new Error('Cần đăng nhập Firebase.'); return user; };
  const owned = (record, user) => !record || normalizeCloudRecord(record, user).creatorId === user.uid;
  const upsertCloud = (record) => {
    if (!record || typeof record !== 'object' || !record.id) return;
    const index = cloud.findIndex((item) => item?.id === record.id);
    if (index >= 0) {
      if (record._deleted || (Number(record.revision) || 0) >= (Number(cloud[index]?.revision) || 0)) {
        cloud = cloud.map((item, i) => (i === index ? record : item));
      }
    } else {
      cloud = [...cloud, record];
    }
  };
  const applyCloudSnapshot = (records) => {
    const incoming = (records || []).filter((r) => r && typeof r === 'object' && r.id);
    const prevById = new Map(cloud.map((item) => [item.id, item]));
    cloud = incoming.map((item) => {
      const prev = prevById.get(item.id);
      if (prev && !item._deleted && (Number(prev.revision) || 0) > (Number(item.revision) || 0)) {
        return prev;
      }
      return item;
    });
  };
  const notify = async () => {
    let pending = [], draftError, timer;
    try {
      pending = await Promise.race([
        Promise.resolve().then(() => drafts.all()),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Trình duyệt chưa trả dữ liệu bản nháp. Không xóa bản nháp; hãy đóng các tab sổ tay khác rồi thử lại.')), draftReadTimeoutMs); })
      ]);
    } catch (error) { draftError = error; }
    finally { clearTimeout(timer); }
    for (const entry of listeners) {
      if (getUser()?.uid !== entry.uid) continue;
      const currentUser = getUser();
      const visible = cloud.map((e) => normalizeCloudRecord(e, currentUser));
      const map = new Map(visible.filter((e) => e.creatorId === entry.uid && !e._deleted).map((e) => [e.id, e]));
      for (const d of pending.filter((d) => d.creatorId === entry.uid).sort((a, b) => a.sequence - b.sequence)) {
        const server = cloud.find((e) => e.id === d.experimentId);
        if (server?._deleted) continue;
        const previous = map.get(d.experimentId);
        let preview = d.experiment;
        let conflict = d.conflict;
        if (previous && d.base) {
          const patch = {...d.patch};
          try {
            if ('tlcTimeline' in patch) {
              patch.tlcTimeline = mergePlates(d.base.tlcTimeline, previous.tlcTimeline, patch.tlcTimeline, d.allowedDeletes);
            }
          } catch (error) {
            // Keep the server plates visible. The conflicting edit remains in IndexedDB.
            delete patch.tlcTimeline;
            conflict = error.message;
          }
          preview = deriveExperiment({...mergePatch(previous, patch), revision:d.experiment.revision, updatedAt:d.experiment.updatedAt});
        }
        map.set(d.experimentId, { ...preview, ...(server?.inTrash && d.kind !== 'restore' ? { inTrash: true, trashedAt: server.trashedAt } : {}), demoPending: true, demoConflict: conflict || previous?.demoConflict || '' });
      }
      const legacyOwners = [];
      if (currentUser.isLocal && currentUser.displayName?.trim()) for (const item of visible) {
        if (item.creatorId === entry.uid || item._deleted || !/^(student-|stu_)/.test(item.creatorId || '') || String(item.researcher || '').trim().toLowerCase() !== currentUser.displayName.trim().toLowerCase()) continue;
        let owner = legacyOwners.find((o) => o.id === item.creatorId);
        if (!owner) { owner = { id: item.creatorId, email: item.creatorEmail || '', codes: [] }; legacyOwners.push(owner); }
        owner.codes.push(item.code);
      }
      entry.callback([...map.values()], pending.some((d) => d.creatorId === entry.uid) ? 'firebase-pending' : 'firebase', { legacyOwners, cloudLoaded: entry.cloudLoaded });
      if (draftError) entry.onError?.(new Error('Không đọc được bản nháp trên trình duyệt; dữ liệu cloud vẫn được hiển thị. ' + draftError.message));
    }
  };
  async function commit(draft) {
    requireFullRecord(draft.experiment);
    if (draft.base) requireFullRecord(draft.base);
    const user = uid(); if (draft.creatorId !== user.uid) throw new Error('Tài khoản đã đổi.');
    const result = await driver.transaction(draft.experimentId, (raw) => {
      if (!owned(raw, user)) throw new Error('Không có quyền sửa thí nghiệm.');
      const current = raw && normalizeCloudRecord(canonicalValue(raw) || raw, user);
      if (raw?.lastMutationId === draft.id) return raw;
      if (current?._deleted || (!current && draft.base)) throw new Error('Bản đã xóa; không ghi lại dữ liệu cũ.');
      if (current?.inTrash && !['trash', 'restore'].includes(draft.kind)) throw new Error('Thí nghiệm đã vào thùng rác.');
      if (current && !draft.base) throw new Error('ID thí nghiệm đã tồn tại.');
      const switchedClient = Boolean(clientId && raw?.lastClientId && raw.lastClientId !== clientId);
      const nextSwitchCount = (raw?.clientSwitchCount || 0) + (switchedClient ? 1 : 0);
      const sameClientWriter = Boolean(
        clientId &&
        raw?.lastClientId === clientId &&
        draft.base?.lastClientId === clientId &&
        (raw?.clientSwitchCount || 0) === (draft.base?.clientSwitchCount || 0)
      );
      const patch = {...draft.patch};
      if (current) {
        const normBase = normalizeCloudRecord(canonicalValue(draft.base) || draft.base, user);
        const incoming = patch.tlcTimeline;
        delete patch.tlcTimeline;
        if (sameClientWriter) protectCollections(normBase, current, patch);
        else {
          const expected = normalizeCloudRecord(canonicalValue(deriveExperiment(mergePatch(normBase, patch))), user);
          assertPatchCompatible(normBase, current, patch, expected);
        }
        if (incoming !== undefined) {
          patch.tlcTimeline = mergePlates(normBase.tlcTimeline, current.tlcTimeline, incoming, draft.allowedDeletes);
        }
      }
      const preserveLegacyOwner = Boolean(raw && user?.isLocal && user.legacyOwnerIds?.includes(raw.creatorId));
      return clean({
        ...deriveExperiment({
          ...(current ? mergePatch(current, patch) : draft.experiment),
          id: draft.experimentId,
          creatorId: preserveLegacyOwner ? raw.creatorId : user.uid,
          creatorEmail: preserveLegacyOwner ? (raw.creatorEmail || user.email) : user.email,
          lastMutationId: draft.id,
          ...(clientId ? { lastClientId: clientId, clientSwitchCount: nextSwitchCount } : {}),
          revision: (current?.revision || 0) + 1,
          updatedAt: new Date().toISOString()
        }),
        lastMutationId: draft.id,
        ...(clientId ? { lastClientId: clientId, clientSwitchCount: nextSwitchCount } : {})
      });
    });
    upsertCloud(result);
    await drafts.delete(draft.id);
    return result;
  }
  async function drain(experimentId) {
    if (draining.has(experimentId)) return;
    draining.add(experimentId);
    try {
      const queue = queues.get(experimentId);
      while (queue && queue.length > 0) {
        if (saveDebounceMs > 0 && queue[0]?.draft.kind === 'edit' && online()) {
          const startedWait = Date.now();
          while (online() && Date.now() - startedWait < 800) {
            const lenBefore = queue.length;
            await new Promise((r) => setTimeout(r, saveDebounceMs));
            if (queue.length === lenBefore) break;
          }
        }
        const batch = [queue.shift()];
        if (batch[0].draft.kind === 'edit' && batch[0].draft.base) {
          while (
            queue.length > 0 &&
            queue[0].draft.kind === 'edit' &&
            queue[0].draft.base &&
            queue[0].draft.creatorId === batch[0].draft.creatorId
          ) {
            // Only coalesce consecutive edits. Independent stale snapshots need separate transactions.
            const previous = batch.at(-1).draft.experiment;
            const next = queue[0].draft;
            if ('tlcTimeline' in next.patch || 'tlcTimeline' in batch[0].draft.patch) break;
            try { protectCollections(next.base, previous, next.patch); }
            catch { break; }
            batch.push(queue.shift());
          }
        }

        let effectiveDraft = batch[0].draft;
        if (batch.length > 1) {
          const combinedPatch = batch.reduce((acc, item) => mergePatch(acc, item.draft.patch), {});
          const latest = batch.at(-1).draft;
          effectiveDraft = { ...latest, base: batch[0].draft.base, patch: combinedPatch, allowedDeletes: batch.flatMap(item=>item.draft.allowedDeletes || []) };
          await drafts.put(effectiveDraft);
          for (let i = 0; i < batch.length - 1; i++) {
            await drafts.delete(batch[i].draft.id);
          }
        }

        if (!online()) {
          await notify();
          for (const item of batch) {
            item.resolve({ success: true, pending: true, mode: 'firebase-pending', data: effectiveDraft.experiment });
          }
          continue;
        }

        try {
          // Replay any older durable drafts for this experiment in sequence order before committing effectiveDraft
          const allPending = (await drafts.all())
            .filter((d) => d.creatorId === effectiveDraft.creatorId && d.experimentId === experimentId && d.sequence < batch[0].draft.sequence)
            .sort((a, b) => a.sequence - b.sequence);
          for (const older of allPending) {
            try {
              await commit(older);
            } catch (olderErr) {
              if (!isTransientNetworkError(olderErr)) {
                await drafts.put({ ...older, conflict: olderErr.message });
              }
              throw olderErr;
            }
          }

          const data = await commit(effectiveDraft);
          await notify();
          for (const item of batch) {
            item.resolve({ success: true, mode: 'firebase', data });
          }
        } catch (error) {
          if (isTransientNetworkError(error)) {
            await notify();
            for (const item of batch) {
              item.resolve({ success: true, pending: true, mode: 'firebase-pending', data: effectiveDraft.experiment });
            }
          } else {
            await drafts.put({ ...effectiveDraft, conflict: error.message });
            await notify();
            for (const item of batch) {
              item.resolve({ success: false, error });
            }
          }
        }
      }
    } finally {
      draining.delete(experimentId);
      if (queues.get(experimentId)?.length === 0) queues.delete(experimentId);
    }
  }
  async function save(experiment, options = {}) {
    let draft;
    let draftSaved = false;
    try {
      const user = uid();
      if (experiment.creatorId !== user.uid || (options.user && options.user.uid !== user.uid)) throw new Error('Không có quyền ghi thí nghiệm.');
      requireFullRecord(experiment);
      if (options.base) requireFullRecord(options.base);
      const base = options.base ? clean(options.base) : null;
      const patch = clean(options.patch || (base ? changedFields(base, experiment) : {}) || {});
      for (const key of ['revision', 'updatedAt', 'auditTrail', 'creatorId', 'creatorEmail', 'lastMutationId', 'lastClientId', 'clientSwitchCount']) delete patch[key];
      const allowedDeletes = options.allowedDeletes || [];
      if (base && 'tlcTimeline' in patch) {
        mergePlates(base.tlcTimeline, base.tlcTimeline, patch.tlcTimeline, allowedDeletes);
      }
      draft = { allowedDeletes, id: crypto.randomUUID(), experimentId: experiment.id, creatorId: user.uid, experiment: clean(deriveExperiment(experiment)), base, patch, kind: options.kind || 'edit', sequence: Date.now() * 1000 + sequence++ % 1000 };
      await drafts.put(draft);
      draftSaved = true;
      if (!online()) { await notify(); return { success: true, pending: true, mode: 'firebase-pending', data: draft.experiment }; }
      return await new Promise((resolve) => {
        let queue = queues.get(experiment.id);
        if (!queue) { queue = []; queues.set(experiment.id, queue); }
        queue.push({ draft, resolve });
        void drain(experiment.id);
      });
    } catch (error) {
      if (draft && draftSaved && isTransientNetworkError(error)) {
        await notify(); return { success: true, pending: true, mode: 'firebase-pending', data: draft.experiment };
      }
      if (draft && draftSaved) {
        try { await drafts.put({ ...draft, conflict: error.message }); } catch {}
      }
      await notify();
      return { success: false, error };
    }
  }
  async function retry() {
    if (retrying) return retrying;
    retrying = (async () => {
      if (!getUser() || !online()) return;
      const blocked = new Set();
      for (const draft of (await drafts.all()).sort((a, b) => a.sequence - b.sequence)) {
        if (draft.creatorId !== getUser()?.uid || blocked.has(draft.experimentId) || draining.has(draft.experimentId)) continue;
        try { await commit(draft); } catch (error) {
          blocked.add(draft.experimentId);
          if (!isTransientNetworkError(error)) await drafts.put({ ...draft, conflict: error.message });
        }
      }
      await notify();
    })().finally(() => { retrying = null; });
    return retrying;
  }
  async function pull() {
    await retry();
    if (online()) {
      const records = driver.refresh ? await driver.refresh() : await driver.readAll();
      if (Array.isArray(records)) {
        for (const entry of listeners) entry.cloudLoaded = true;
        applyCloudSnapshot(records);
      }
      await retry();
    }
    await notify();
  }
  function subscribe(callback, userId, onError) {
    const entry = { callback, uid: userId, onError, cloudLoaded: false }; listeners.add(entry);
    const timer = setTimeout(() => onError?.(new Error('Chưa nhận được danh sách từ Firebase sau 20 giây. Hãy thử tải lại dữ liệu. Chưa thể kết luận tài khoản không có thí nghiệm.')), loadTimeoutMs);
    const stop = driver.subscribe((records) => {
      entry.cloudLoaded = true; clearTimeout(timer);
      applyCloudSnapshot(records);
      void notify().catch(onError); void retry().catch(onError);
    }, (error) => { clearTimeout(timer); onError?.(error); });
    void notify().catch(onError);
    return () => { clearTimeout(timer); listeners.delete(entry); stop(); };
  }
  async function conflict(id) {
    const user = uid(), raw = await driver.read(id);
    if (!owned(raw, user)) throw new Error('Không có quyền đọc bản này.');
    const own = (await drafts.all()).filter((d) => d.creatorId === user.uid && d.experimentId === id).sort((a, b) => a.sequence - b.sequence);
    if (!own.length) throw new Error('Không còn bản nháp xung đột.');
    return { experimentId: id, uid: user.uid, cloud: raw ? normalizeCloudRecord(raw, user) : null, local: own.at(-1).experiment, draftIds: own.map((d) => d.id), fingerprint: canonicalString(raw), purged: !!raw?._deleted };
  }
  async function resolve(snapshot, choice) {
    const user = uid();
    if (snapshot.uid !== user.uid || !['cloud', 'local'].includes(choice)) throw new Error('Lựa chọn hoặc tài khoản không hợp lệ.');
    const own = (await drafts.all()).filter((d) => d.creatorId === user.uid && d.experimentId === snapshot.experimentId).sort((a, b) => a.sequence - b.sequence);
    if (JSON.stringify(own.map((d) => d.id)) !== JSON.stringify(snapshot.draftIds)) throw new Error('Bản nháp đã đổi; mở lại hộp thoại.');
    if (choice === 'local') {
      const updated = await driver.transaction(snapshot.experimentId, (raw) => {
        if (!owned(raw, user) || !raw || raw._deleted || raw.inTrash) throw new Error('Không ghi đè bản đã xóa hoặc không thuộc tài khoản.');
        if (canonicalString(raw) !== snapshot.fingerprint) throw new Error('Cloud đã thay đổi; chọn lại sau khi xem bản mới.');
        const preserveLegacyOwner = Boolean(raw && user?.isLocal && user.legacyOwnerIds?.includes(raw.creatorId));
        const current = normalizeCloudRecord(raw, user);
        const patch = own.reduce((acc, d) => mergePatch(acc, d.patch), {});
        const base = own[0].base;
        requireFullRecord(base);
        const incoming = patch.tlcTimeline;
        delete patch.tlcTimeline;
        protectCollections(base, current, patch);
        if (incoming !== undefined) {
          patch.tlcTimeline = mergePlates(base.tlcTimeline, current.tlcTimeline, incoming,
            own.flatMap(d => d.allowedDeletes || []), true);
        }
        return clean({
          ...deriveExperiment({
            ...mergePatch(current, patch),
            id: raw.id,
            creatorId: preserveLegacyOwner ? raw.creatorId : user.uid,
            creatorEmail: preserveLegacyOwner ? (raw.creatorEmail || user.email) : user.email,
            ...(clientId ? { lastClientId: clientId } : {}),
            revision: (raw.revision || 0) + 1,
            updatedAt: new Date().toISOString()
          }),
          ...(clientId ? { lastClientId: clientId } : {})
        });
      });
      upsertCloud(updated);
    }
    for (const id of snapshot.draftIds) await drafts.delete(id);
    applyCloudSnapshot(await driver.readAll()); await notify();
  }
  async function purge(ids) {
    try {
      const user = uid();
      for (const id of ids) {
        const tombstone = await driver.transaction(id, (raw) => {
          if (!raw || !owned(raw, user) || !raw.inTrash) throw new Error('Chỉ xóa vĩnh viễn thí nghiệm của bạn trong thùng rác.');
          // Tombstone retains required schema and blocks stale tabs from recreating the record.
          return { id, code: raw.code, title: raw.title, creatorId: raw.creatorId || user.uid, _deleted: true, inTrash: true, revision: (raw.revision || 0) + 1, updatedAt: new Date().toISOString() };
        });
        upsertCloud(tombstone);
      }
      await notify(); return { success: true, count: ids.length };
    } catch (error) { return { success: false, error }; }
  }
  return { save, subscribe, retry, pull, notify, conflict, resolve, purge };
}
