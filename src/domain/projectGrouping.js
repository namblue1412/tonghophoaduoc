import { asArray } from './experiment.js';
import { compareExperimentCodesNatural } from './labWorkbench.js';

export const GROUPING_UNDO_STORAGE_PREFIX = 'medchem_grouping_undo_v3';

function resolveStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

export function getGroupingUndoStorageKey(uid) {
  return `${GROUPING_UNDO_STORAGE_PREFIX}:${String(uid || '').trim()}`;
}

export function readGroupingUndoHistory(uid, explicitStorage) {
  if (!uid) return [];
  const storage = resolveStorage(explicitStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(getGroupingUndoStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.operationId && Array.isArray(item.entries)) : [];
  } catch {
    return [];
  }
}

export function writeGroupingUndoHistory(uid, history = [], explicitStorage) {
  if (!uid) return [];
  const safe = asArray(history).slice(0, 15);
  const storage = resolveStorage(explicitStorage);
  if (storage) {
    try {
      storage.setItem(getGroupingUndoStorageKey(uid), JSON.stringify(safe));
    } catch {}
  }
  return safe;
}

/**
 * Extracts canonical Topics, Projects (distinguishing confirmed `projectId` projects from
 * legacy name-only `projectName` buckets without fuzzy-merging similar names), and Series (`seriesId`).
 */
export function extractProjectHierarchyCatalog(experiments = []) {
  const topicsMap = new Map();
  const projectsMap = new Map();
  const legacyProjectNamesMap = new Map();
  const seriesMap = new Map();

  for (const exp of asArray(experiments)) {
    if (!exp || exp.inTrash) continue;

    if (exp.topicId && exp.topicName) {
      if (!topicsMap.has(exp.topicId)) {
        topicsMap.set(exp.topicId, {
          topicId: exp.topicId,
          topicName: String(exp.topicName).trim(),
          count: 0
        });
      }
      topicsMap.get(exp.topicId).count += 1;
    }

    const pName = String(exp.projectName || '').trim();
    const pId = String(exp.projectId || '').trim();
    if (pId) {
      if (!projectsMap.has(pId)) {
        projectsMap.set(pId, {
          projectId: pId,
          projectName: pName || pId,
          topicId: exp.topicId || '',
          topicName: exp.topicName || '',
          isLegacyUnmapped: false,
          experimentIds: []
        });
      }
      projectsMap.get(pId).experimentIds.push(exp.id);
    } else if (pName) {
      // Exact case-sensitive / trimmed key so near-names like "D1" and "D1 " don't collide unpredictably,
      // and similar names like "Coumarin" vs "Coumarin A" are NEVER auto-merged.
      if (!legacyProjectNamesMap.has(pName)) {
        legacyProjectNamesMap.set(pName, {
          projectId: '',
          legacyKey: `legacy:${pName}`,
          projectName: pName,
          isLegacyUnmapped: true,
          experimentIds: []
        });
      }
      legacyProjectNamesMap.get(pName).experimentIds.push(exp.id);
    }

    const sId = String(exp.seriesId || '').trim();
    const sName = String(exp.seriesName || '').trim();
    if (sId) {
      if (!seriesMap.has(sId)) {
        seriesMap.set(sId, {
          seriesId: sId,
          seriesName: sName || sId,
          projectId: pId,
          projectName: pName,
          experimentIds: []
        });
      }
      seriesMap.get(sId).experimentIds.push(exp.id);
    }
  }

  return {
    topics: [...topicsMap.values()],
    projects: [...projectsMap.values()],
    legacyProjects: [...legacyProjectNamesMap.values()],
    series: [...seriesMap.values()]
  };
}

/**
 * Builds a deterministic, side-effect-free preview of a batch grouping / reorganization operation:
 * - 'assign'             : Assign/move selected runs to a Topic / Project / Series (existing by ID or newly created)
 * - 'remove_from_series' : Detach selected runs from their current series (keeping project intact)
 * - 'remove_from_group'  : Detach selected runs from both project and series
 * - 'split_series'       : Move selected runs into a brand-new series ID
 * - 'merge_series'       : Merge all runs from `sourceSeriesIds` into target series ID
 *
 * Never mutates experiment `code`, `id`, `samples`, `tlcTimeline`, weighings, or timers.
 */
export function previewGroupingOperation({
  experiments = [],
  selectedIds = [],
  sourceSeriesIds = [],
  currentUid = '',
  mode = 'assign',
  destination = {},
  conditionLabelsById = {},
  operationId = `grp-op-${crypto.randomUUID()}`
} = {}) {
  const allList = asArray(experiments);
  const catalog = extractProjectHierarchyCatalog(allList);

  const targetIdSet = new Set(asArray(selectedIds).filter(Boolean));
  if (mode === 'merge_series' && asArray(sourceSeriesIds).length > 0) {
    const srcSet = new Set(asArray(sourceSeriesIds));
    for (const exp of allList) {
      if (!exp.inTrash && srcSet.has(exp.seriesId)) targetIdSet.add(exp.id);
    }
  }

  const selectedList = allList
    .filter((e) => targetIdSet.has(e.id))
    .sort(compareExperimentCodesNatural);

  // Resolve target Topic / Project / Series IDs deterministically (reusing existing IDs when matched!)
  let nextTopicId = String(destination.topicId || '').trim();
  let nextTopicName = String(destination.topicName || '').trim();
  if (nextTopicId) {
    const existingTopic = catalog.topics.find((t) => t.topicId === nextTopicId);
    if (existingTopic && !nextTopicName) nextTopicName = existingTopic.topicName;
  } else if (nextTopicName) {
    const matchedTopic = catalog.topics.find((t) => t.topicName === nextTopicName);
    nextTopicId = matchedTopic ? matchedTopic.topicId : `TOP-${operationId.slice(-8)}`;
  }

  let nextProjectId = String(destination.projectId || '').trim();
  let nextProjectName = String(destination.projectName || '').trim();
  if (nextProjectId) {
    const existingProj = catalog.projects.find((p) => p.projectId === nextProjectId);
    if (existingProj && !nextProjectName) nextProjectName = existingProj.projectName;
  } else if (nextProjectName) {
    const matchedProj = catalog.projects.find((p) => p.projectName === nextProjectName);
    nextProjectId = matchedProj ? matchedProj.projectId : `PRJ-${operationId.slice(-8)}`;
  }

  let nextSeriesId = String(destination.seriesId || '').trim();
  let nextSeriesName = String(destination.seriesName || '').trim();
  if (mode === 'split_series') {
    nextSeriesId = `SER-${operationId.slice(-8)}`;
    nextSeriesName = nextSeriesName || 'Loạt khảo sát tách mới';
  } else if (nextSeriesId) {
    const existingSer = catalog.series.find((s) => s.seriesId === nextSeriesId);
    if (existingSer && !nextSeriesName) nextSeriesName = existingSer.seriesName;
  } else if (nextSeriesName) {
    // Reuse existing seriesId if an existing series in this account already has the exact same name
    const matchedSer = catalog.series.find((s) => s.seriesName === nextSeriesName);
    nextSeriesId = matchedSer ? matchedSer.seriesId : `SER-${operationId.slice(-8)}`;
  }

  const rows = [];
  const unauthorizedRows = [];
  const crossSeriesWarnings = [];

  for (const exp of selectedList) {
    const authorized = Boolean(currentUid && exp.creatorId === currentUid && !exp.inTrash);

    let targetTopicId = exp.topicId || '';
    let targetTopicName = exp.topicName || '';
    let targetProjectId = exp.projectId || '';
    let targetProjectName = exp.projectName || '';
    let targetSeriesId = exp.seriesId || '';
    let targetSeriesName = exp.seriesName || '';
    let targetConditionLabel =
      conditionLabelsById[exp.id] !== undefined
        ? String(conditionLabelsById[exp.id]).trim()
        : String(exp.conditionLabel || '').trim();

    if (mode === 'remove_from_series') {
      targetSeriesId = '';
      targetSeriesName = '';
    } else if (mode === 'remove_from_group') {
      targetProjectId = '';
      targetProjectName = '';
      targetSeriesId = '';
      targetSeriesName = '';
    } else {
      if (destination.updateTopic || nextTopicName || nextTopicId) {
        targetTopicId = nextTopicName ? nextTopicId : '';
        targetTopicName = nextTopicName;
      }
      if (destination.updateProject !== false && (nextProjectName || nextProjectId || destination.clearProject)) {
        targetProjectId = destination.clearProject ? '' : nextProjectId;
        targetProjectName = destination.clearProject ? '' : nextProjectName;
      }
      if (destination.updateSeries !== false && (nextSeriesName || nextSeriesId || destination.clearSeries || mode === 'split_series' || mode === 'merge_series')) {
        targetSeriesId = destination.clearSeries ? '' : nextSeriesId;
        targetSeriesName = destination.clearSeries ? '' : nextSeriesName;
      }
    }

    const alreadyInDifferentSeries = Boolean(
      exp.seriesId &&
        targetSeriesId &&
        exp.seriesId !== targetSeriesId
    );

    if (alreadyInDifferentSeries) {
      crossSeriesWarnings.push({
        id: exp.id,
        code: exp.code || exp.id,
        fromSeriesName: exp.seriesName || exp.seriesId,
        toSeriesName: targetSeriesName || targetSeriesId
      });
    }

    const patch = {
      topicId: targetTopicId,
      topicName: targetTopicName,
      projectId: targetProjectId,
      projectName: targetProjectName,
      seriesId: targetSeriesId,
      seriesName: targetSeriesName,
      conditionLabel: targetConditionLabel,
      lastGroupingOpId: operationId
    };

    const changed =
      (exp.topicId || '') !== targetTopicId ||
      (exp.topicName || '') !== targetTopicName ||
      (exp.projectId || '') !== targetProjectId ||
      (exp.projectName || '') !== targetProjectName ||
      (exp.seriesId || '') !== targetSeriesId ||
      (exp.seriesName || '') !== targetSeriesName ||
      (exp.conditionLabel || '') !== targetConditionLabel;

    const row = {
      id: exp.id,
      code: exp.code || '',
      title: exp.title || '',
      authorized,
      inTrash: Boolean(exp.inTrash),
      changed,
      oldTopicId: exp.topicId || '',
      oldTopicName: exp.topicName || '',
      newTopicId: targetTopicId,
      newTopicName: targetTopicName,
      oldProjectId: exp.projectId || '',
      oldProjectName: exp.projectName || '',
      newProjectId: targetProjectId,
      newProjectName: targetProjectName,
      oldSeriesId: exp.seriesId || '',
      oldSeriesName: exp.seriesName || '',
      newSeriesId: targetSeriesId,
      newSeriesName: targetSeriesName,
      oldConditionLabel: exp.conditionLabel || '',
      newConditionLabel: targetConditionLabel,
      alreadyInDifferentSeries,
      patch,
      undoRecord: {
        experimentId: exp.id,
        code: exp.code || '',
        before: {
          topicId: exp.topicId || '',
          topicName: exp.topicName || '',
          projectId: exp.projectId || '',
          projectName: exp.projectName || '',
          seriesId: exp.seriesId || '',
          seriesName: exp.seriesName || '',
          conditionLabel: exp.conditionLabel || ''
        },
        after: {
          topicId: targetTopicId,
          topicName: targetTopicName,
          projectId: targetProjectId,
          projectName: targetProjectName,
          seriesId: targetSeriesId,
          seriesName: targetSeriesName,
          conditionLabel: targetConditionLabel
        }
      }
    };

    rows.push(row);
    if (!authorized) unauthorizedRows.push(row);
  }

  // Check duplicate codes across the destination series/project (existing unselected members + selected runs)
  const destinationPeerSet = new Set(rows.map((r) => r.id));
  const finalGroupPeers = [
    ...rows.map((r) => ({ id: r.id, code: r.code })),
    ...allList
      .filter((e) => {
        if (e.inTrash || destinationPeerSet.has(e.id)) return false;
        if (nextSeriesId && e.seriesId === nextSeriesId) return true;
        if (!nextSeriesId && nextProjectId && e.projectId === nextProjectId) return true;
        return false;
      })
      .map((e) => ({ id: e.id, code: e.code || '' }))
  ];

  const codeBuckets = new Map();
  for (const item of finalGroupPeers) {
    const normCode = String(item.code || '').trim().toUpperCase();
    if (!normCode) continue;
    if (!codeBuckets.has(normCode)) codeBuckets.set(normCode, []);
    codeBuckets.get(normCode).push(item.id);
  }

  const duplicateCodes = [...codeBuckets.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([code, ids]) => ({ code, experimentIds: ids }));

  // Detect any source projects/series that would become empty after moving these runs
  const movedOutProjects = new Set();
  for (const row of rows) {
    if (row.oldProjectName && row.oldProjectName !== row.newProjectName) {
      const remainingInOld = allList.filter(
        (e) => !e.inTrash && !targetIdSet.has(e.id) && e.projectName === row.oldProjectName
      );
      if (remainingInOld.length === 0) movedOutProjects.add(row.oldProjectName);
    }
  }

  return {
    operationId,
    mode,
    totalCount: rows.length,
    changedCount: rows.filter((r) => r.changed && r.authorized).length,
    rows,
    unauthorizedRows,
    crossSeriesWarnings,
    duplicateCodes,
    emptiedSourceProjects: [...movedOutProjects],
    canCommit: rows.length > 0 && unauthorizedRows.length === 0
  };
}

/**
 * Prepares safe undo patches for a previous grouping operation.
 * Restores ONLY grouping fields (`topic*`, `project*`, `series*`, `conditionLabel`),
 * NEVER reverting chemistry data, weighings, TLCs, timers, or samples edited after grouping.
 * Skips any experiment whose grouping fields were subsequently changed to a different group.
 */
export function buildUndoGroupingPatches({
  experiments = [],
  undoOperation,
  currentUid = '',
  undoOperationId = `grp-undo-${crypto.randomUUID()}`
} = {}) {
  if (!undoOperation || !Array.isArray(undoOperation.entries)) {
    throw new Error('Không tìm thấy lịch sử gom nhóm để hoàn tác.');
  }
  const byId = new Map(asArray(experiments).map((e) => [e.id, e]));
  const patches = [];
  const skippedConflicts = [];

  for (const entry of undoOperation.entries) {
    const current = byId.get(entry.experimentId);
    if (!current || current.inTrash) {
      skippedConflicts.push({
        experimentId: entry.experimentId,
        code: entry.code,
        reason: 'Phản ứng không còn tồn tại hoặc đang ở thùng rác'
      });
      continue;
    }
    if (currentUid && current.creatorId !== currentUid) {
      skippedConflicts.push({
        experimentId: entry.experimentId,
        code: current.code,
        reason: 'Không thuộc quyền sở hữu của tài khoản hiện tại'
      });
      continue;
    }

    // Check if grouping fields were changed to something else after this grouping operation
    const groupingDiverged =
      (current.projectId || '') !== (entry.after.projectId || '') ||
      (current.projectName || '') !== (entry.after.projectName || '') ||
      (current.seriesId || '') !== (entry.after.seriesId || '') ||
      (current.seriesName || '') !== (entry.after.seriesName || '');

    if (groupingDiverged) {
      skippedConflicts.push({
        experimentId: current.id,
        code: current.code,
        reason: 'Phân nhóm đã được thay đổi bởi thao tác mới hơn — giữ nguyên phân nhóm mới'
      });
      continue;
    }

    patches.push({
      experimentId: current.id,
      code: current.code,
      patch: {
        ...entry.before,
        lastGroupingOpId: undoOperationId
      }
    });
  }

  return {
    undoOperationId,
    patches,
    skippedConflicts
  };
}
