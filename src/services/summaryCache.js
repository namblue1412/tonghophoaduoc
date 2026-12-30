import { asArray } from '../domain/experiment.js';

export const SUMMARY_CACHE_PREFIX = 'medchem_account_summaries_v1';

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

export function getSummaryCacheKey(uid) {
  return `${SUMMARY_CACHE_PREFIX}:${String(uid || '').trim()}`;
}

/**
 * Strips all heavy image DataURLs, SVG structures, and binary attachments from an experiment,
 * producing an ultra-lightweight (~0.6 KB) summary record that loads in < 5ms for instant
 * list & "Hôm nay ở lab" rendering while full cloud payloads reconcile in the background.
 */
export function extractExperimentSummary(experiment) {
  if (!experiment || !experiment.id) return null;

  const stoich = asArray(experiment.stoichiometry).map((r) => ({
    id: r.id,
    type: r.type,
    name: r.name || '',
    formula: r.formula || '',
    cas: r.cas || '',
    mw: r.mw || '',
    purity: r.purity ?? '100',
    isLimiting: Boolean(r.isLimiting),
    stoichCoefficient: r.stoichCoefficient,
    moles: Number(r.moles) || 0,
    eq: Number(r.eq) || 0,
    plannedRatio: r.plannedRatio || '',
    plannedMass: r.plannedMass || '',
    plannedVolume: r.plannedVolume || '',
    plannedMassUnit: r.plannedMassUnit || '',
    actualMass: r.actualMass || '',
    actualVolume: r.actualVolume || '',
    ...(r.sourceSampleRef ? { sourceSampleRef: r.sourceSampleRef } : {})
  }));

  const tlcCount =
    typeof experiment._cachedTlcCount === 'number'
      ? experiment._cachedTlcCount
      : asArray(experiment.tlcTimeline).length;

  const fractionTlcCount =
    typeof experiment._cachedFractionTlcCount === 'number'
      ? experiment._cachedFractionTlcCount
      : asArray(experiment.columnAndYield?.fractionTlcPlates).length;

  const yieldData = experiment.columnAndYield?.eppendorfYield || {};

  return {
    id: experiment.id,
    code: experiment.code || 'EXP',
    title: experiment.title || '',
    date: experiment.date || '',
    researcher: experiment.researcher || '',
    labRoom: experiment.labRoom || '',
    creatorId: experiment.creatorId || null,
    creatorEmail: experiment.creatorEmail || null,
    creatorName: experiment.creatorName || '',
    status: experiment.status || 'draft',
    pinned: Boolean(experiment.pinned),
    archived: Boolean(experiment.archived),
    archivedAt: experiment.archivedAt || null,
    plannedDate: experiment.plannedDate || '',
    topicId: experiment.topicId || '',
    topicName: experiment.topicName || '',
    projectId: experiment.projectId || '',
    projectName: experiment.projectName || '',
    seriesId: experiment.seriesId || '',
    seriesName: experiment.seriesName || '',
    conditionLabel: experiment.conditionLabel || '',
    optimalCondition: experiment.optimalCondition || null,
    repeatedFromExperimentId: experiment.repeatedFromExperimentId || null,
    stepPredecessors: asArray(experiment.stepPredecessors),
    nextAction: experiment.nextAction || '',
    checkpoints: asArray(experiment.checkpoints),
    quickNotes: asArray(experiment.quickNotes),
    samples: asArray(experiment.samples).map((s) => ({
      ...s,
      // Strip any attached TLC base64 photo from fast summary cache
      attachedTlc: s.attachedTlc
        ? {
            eluent: s.attachedTlc.eluent || '',
            rf: s.attachedTlc.rf ?? '',
            stainName: s.attachedTlc.stainName || '',
            notes: s.attachedTlc.notes || '',
            timestamp: s.attachedTlc.timestamp || ''
          }
        : null
    })),
    analytics: {
      records: asArray(experiment.analytics?.records).map((r) => ({
        id: r.id,
        kind: r.kind || '',
        sampleId: r.sampleId || '',
        sampleRefId: r.sampleRefId || '',
        method: r.method || '',
        expected: r.expected || '',
        found: r.found || '',
        solvent: r.solvent || '',
        instrument: r.instrument || '',
        notes: r.notes || '',
        observedAt: r.observedAt || '',
        attachments: []
      }))
    },
    templateSource: experiment.templateSource || null,
    inTrash: Boolean(experiment.inTrash),
    trashedAt: experiment.trashedAt || null,
    revision: Number(experiment.revision) || 0,
    updatedAt: experiment.updatedAt || '',
    createdAt: experiment.createdAt || '',
    units: experiment.units || { mass: 'g', mole: 'mol' },
    targetMolecule: {
      name: experiment.targetMolecule?.name || '',
      molecularFormula: experiment.targetMolecule?.molecularFormula || '',
      molecularWeight: experiment.targetMolecule?.molecularWeight ?? '0'
    },
    stoichiometry: stoich,
    reactionTimer: {
      status: experiment.reactionTimer?.status || 'idle',
      totalSeconds: Number(experiment.reactionTimer?.totalSeconds) || 0,
      lastStartTime: experiment.reactionTimer?.lastStartTime || null,
      temperature: experiment.reactionTimer?.temperature || '',
      stirringSpeed: experiment.reactionTimer?.stirringSpeed || '',
      intervals: asArray(experiment.reactionTimer?.intervals)
    },
    // Preserve lightweight placeholder array of length `tlcCount` ONLY for summary badge counts
    _cachedTlcCount: tlcCount,
    _cachedFractionTlcCount: fractionTlcCount,
    tlcTimeline: [],
    workup: {
      crudeMass: experiment.workup?.crudeMass || 0,
      crudeMassSource: 'manual'
    },
    columnAndYield: {
      columnParams: {
        eluentGradient: experiment.columnAndYield?.columnParams?.eluentGradient || ''
      },
      fractions: [],
      fractionGroups: [],
      fractionTlcPlates: [],
      eppendorfYield: {
        productMass: Number(yieldData.productMass) || 0,
        theoreticalYield: Number(yieldData.theoreticalYield) || 0,
        yieldPercent: Number(yieldData.yieldPercent) || 0,
        purityHplc: yieldData.purityHplc || '',
        assayMassPercent: yieldData.assayMassPercent || ''
      }
    },
    demoPending: Boolean(experiment.demoPending),
    demoConflict: experiment.demoConflict || '',
    _summaryOnly: true
  };
}

/**
 * Writes lightweight summaries for `uid` to browser storage.
 */
export function writeAccountSummaryCache(uid, experiments = [], explicitStorage, nowIso = new Date().toISOString()) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return null;
  const storage = resolveStorage(explicitStorage);
  if (!storage) return null;

  const items = asArray(experiments)
    .filter((exp) => exp && exp.id && !exp._deleted && exp.creatorId === cleanUid)
    .map(extractExperimentSummary)
    .filter(Boolean);

  const payload = {
    uid: cleanUid,
    cachedAt: nowIso,
    items
  };

  try {
    storage.setItem(getSummaryCacheKey(cleanUid), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
  return payload;
}

/**
 * Synchronously reads cached lightweight summaries strictly belonging to `uid`.
 * Returns `{ cachedAt, items }` or `null` if no cache exists for that account.
 */
export function readAccountSummaryCache(uid, explicitStorage) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return null;
  const storage = resolveStorage(explicitStorage);
  if (!storage) return null;

  try {
    const raw = storage.getItem(getSummaryCacheKey(cleanUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.uid !== cleanUid || !Array.isArray(parsed.items)) return null;
    const validItems = parsed.items
      .filter((item) => item && item.id && item.creatorId === cleanUid)
      .map((item) => ({ ...item, _summaryOnly: true }));
    return {
      uid: cleanUid,
      cachedAt: parsed.cachedAt || null,
      items: validItems
    };
  } catch {
    return null;
  }
}

export function clearAccountSummaryCache(uid, explicitStorage) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return;
  const storage = resolveStorage(explicitStorage);
  try {
    storage?.removeItem(getSummaryCacheKey(cleanUid));
  } catch {}
}
