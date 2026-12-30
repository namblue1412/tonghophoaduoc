import { asArray } from './experiment.js';

export const SAMPLE_ORIGIN_TYPES = Object.freeze([
  { id: 'reaction', label: 'Hỗn hợp phản ứng', codePrefix: 'RX' },
  { id: 'crude', label: 'Cắn thô sau cô quay', codePrefix: 'THO' },
  { id: 'fraction_pool', label: 'Nhóm phân đoạn gộp', codePrefix: 'GOP' },
  { id: 'purified', label: 'Sản phẩm tinh chế (Eppendorf)', codePrefix: 'SPC' }
]);

export const SAMPLE_ANALYSIS_STATUSES = Object.freeze([
  { id: 'pending', label: 'Chờ phân tích', tone: 'slate' },
  { id: 'submitted_hplc', label: 'Đã gửi HPLC / LC-MS', tone: 'amber' },
  { id: 'submitted_nmr', label: 'Đã gửi NMR / HRMS', tone: 'indigo' },
  { id: 'analyzed', label: 'Đã có kết quả phổ', tone: 'emerald' },
  { id: 'archived', label: 'Lưu mẫu đối chiếu', tone: 'teal' }
]);

export function normalizeSampleCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-');
}

/**
 * Generates a compact, human-readable & camera-fallback alphanumeric sample code
 * (e.g. `SYN04-GOP1`, `SYN04-SPC1`, `SYN04-THO1`) guaranteed unique across `existingSamples`.
 */
export function generateSampleCode({ experimentCode = 'EXP', originType = 'purified', tag = '', existingCodes = [] } = {}) {
  const cleanExp = String(experimentCode || 'EXP')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '') || 'EXP';

  const originMeta = SAMPLE_ORIGIN_TYPES.find((o) => o.id === originType) || SAMPLE_ORIGIN_TYPES[3];
  const prefixTag =
    originType === 'purified' && tag === 'spp'
      ? 'SPP'
      : originMeta.codePrefix;

  const taken = new Set(existingCodes.map(normalizeSampleCode));
  let seq = 1;
  while (taken.has(`${cleanExp}-${prefixTag}${seq}`)) {
    seq += 1;
  }
  return `${cleanExp}-${prefixTag}${seq}`;
}

/**
 * Encodes a compact QR payload containing both the human-readable sampleCode and experimentCode.
 */
export function buildSampleQrPayload(sample, experimentCode = '') {
  const code = normalizeSampleCode(sample?.sampleCode || sample?.id);
  const expCode = String(experimentCode || sample?.lineage?.experimentCode || '').trim().toUpperCase();
  return expCode ? `MEDCHEM:${code}|EXP:${expCode}` : `MEDCHEM:${code}`;
}

/**
 * Extracts the normalized sampleCode from a scanned QR payload, URL hash, or manually typed string.
 */
export function parseSampleLookupQuery(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';

  // Handle MEDCHEM:SYN04-GOP1|EXP:SYN-04
  const medchemMatch = raw.match(/MEDCHEM:([^|\s&#]+)/i);
  if (medchemMatch) return normalizeSampleCode(medchemMatch[1]);

  // Handle URL hash/query ?sample=SYN04-GOP1 or #sample=SYN04-GOP1
  const urlMatch = raw.match(/[?#&]sample=([^&#\s]+)/i);
  if (urlMatch) return normalizeSampleCode(decodeURIComponent(urlMatch[1]));

  return normalizeSampleCode(raw);
}

/**
 * Creates a fully-linked Sample record from any of the 4 lab origin points:
 * - 'reaction'
 * - 'crude' (links crudeTubeId)
 * - 'fraction_pool' (links groupId + exact fractionNumbers [8..12])
 * - 'purified' (links eppendorfTubeId + upstream pooled fraction group & fractionNumbers!)
 */
export function createSampleRecord({
  experiment,
  allExistingCodes = [],
  originType = 'purified',
  customCode = '',
  label = '',
  storageLocation = '',
  initialAmount = '',
  remainingAmount = '',
  amountUnit = '',
  analysisStatus = 'pending',
  notes = '',
  crudeTubeId = null,
  groupId = null,
  eppendorfTubeId = null,
  nowIso = new Date().toISOString()
} = {}) {
  if (!experiment || !experiment.id) {
    throw new Error('Cần chọn phản ứng gốc để tạo mẫu.');
  }

  const column = experiment.columnAndYield || {};
  const groups = asArray(column.fractionGroups);
  const eppTubes = asArray(column.eppendorfYield?.tubes);
  const crudeTubes = asArray(experiment.workup?.crudeTubes);

  const matchedCrudeTube = crudeTubeId ? crudeTubes.find((t) => t.id === crudeTubeId) : null;
  const matchedEppTube = eppendorfTubeId ? eppTubes.find((t) => t.id === eppendorfTubeId) : null;

  // Resolve pooled group: explicit groupId, OR if creating a purified Eppendorf sample without explicit groupId,
  // auto-link if there is a single matching tag ('spc' or 'spp') pooled group!
  let matchedGroup = groupId ? groups.find((g) => String(g.id) === String(groupId)) : null;
  if (!matchedGroup && originType === 'purified') {
    const targetTag = matchedEppTube?.tag || 'spc';
    const sameTagGroups = groups.filter((g) => (g.tag || 'spc') === targetTag);
    if (sameTagGroups.length === 1) {
      matchedGroup = sameTagGroups[0];
    }
  }

  const fractionNumbers = matchedGroup
    ? asArray(matchedGroup.fractionNumbers).map(Number).filter(Number.isFinite)
    : [];
  const fractionRange =
    matchedGroup?.range ||
    (fractionNumbers.length > 0 ? fractionNumbers.map((n) => `F${n}`).join(', ') : '');

  const existingExpCodes = asArray(experiment.samples).map((s) => s.sampleCode);
  const mergedCodes = [...new Set([...allExistingCodes, ...existingExpCodes])];
  const resolvedTag = matchedEppTube?.tag || matchedGroup?.tag || '';

  const sampleCode = customCode.trim()
    ? normalizeSampleCode(customCode)
    : generateSampleCode({
        experimentCode: experiment.code,
        originType,
        tag: resolvedTag,
        existingCodes: mergedCodes
      });

  if (mergedCodes.map(normalizeSampleCode).includes(sampleCode)) {
    throw new Error(`Mã mẫu "${sampleCode}" đã tồn tại. Vui lòng chọn mã khác.`);
  }

  const unit = amountUnit || experiment.units?.mass || 'g';

  const cleanMassStr = (val) => String(Number(Number(val).toFixed(6)));
  let defaultAmount = initialAmount;
  if (defaultAmount === '' || defaultAmount == null) {
    if (originType === 'crude' && matchedCrudeTube?.crudeMass > 0) {
      defaultAmount = cleanMassStr(matchedCrudeTube.crudeMass);
    } else if (originType === 'crude' && Number(experiment.workup?.crudeMass) > 0) {
      defaultAmount = cleanMassStr(experiment.workup.crudeMass);
    } else if (originType === 'purified' && matchedEppTube?.productMass > 0) {
      defaultAmount = cleanMassStr(matchedEppTube.productMass);
    }
  }

  const resolvedInitial = defaultAmount != null && defaultAmount !== '' ? String(defaultAmount) : '';
  const resolvedRemaining =
    remainingAmount != null && remainingAmount !== ''
      ? String(remainingAmount)
      : resolvedInitial;

  const originMeta = SAMPLE_ORIGIN_TYPES.find((o) => o.id === originType) || SAMPLE_ORIGIN_TYPES[3];
  const resolvedLabel =
    String(label || '').trim() ||
    (originType === 'fraction_pool' && matchedGroup
      ? `${matchedGroup.name || 'Mẫu gộp'} (${fractionRange || 'Phân đoạn'})`
      : originType === 'purified' && matchedEppTube
      ? `Sản phẩm ${matchedEppTube.label || 'Eppendorf'} (${matchedEppTube.tag || 'spc'})`
      : originType === 'crude' && matchedCrudeTube
      ? `Cắn thô ${matchedCrudeTube.label || ''}`.trim()
      : `${originMeta.label} · ${experiment.code}`);

  return {
    id: `smp-${crypto.randomUUID()}`,
    sampleCode,
    label: resolvedLabel,
    originType,
    storageLocation: String(storageLocation || '').trim(),
    initialAmount: resolvedInitial,
    remainingAmount: resolvedRemaining,
    amountUnit: unit,
    analysisStatus,
    notes: String(notes || '').trim(),
    attachedTlc: null,
    lineage: {
      experimentId: experiment.id,
      experimentCode: experiment.code || '',
      experimentTitle: experiment.title || '',
      crudeTubeId: matchedCrudeTube?.id || null,
      crudeTubeLabel: matchedCrudeTube?.label || null,
      groupId: matchedGroup?.id || null,
      groupName: matchedGroup?.name || null,
      groupTag: matchedGroup?.tag || null,
      fractionNumbers,
      fractionRange,
      eppendorfTubeId: matchedEppTube?.id || null,
      eppendorfTubeLabel: matchedEppTube?.label || null,
      eppendorfTag: matchedEppTube?.tag || null
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

/**
 * Flattens all samples across a user's active (non-trashed) experiments with live resolved lineage.
 */
export function collectAllUserSamples(experiments = []) {
  const entries = [];
  for (const exp of asArray(experiments)) {
    if (!exp || exp.inTrash) continue;
    for (const sample of asArray(exp.samples)) {
      entries.push(resolveSampleFullLineage(sample, exp));
    }
  }
  entries.sort(
    (a, b) =>
      (Date.parse(b.sample.updatedAt || b.sample.createdAt || 0) || 0) -
      (Date.parse(a.sample.updatedAt || a.sample.createdAt || 0) || 0)
  );
  return entries;
}

/**
 * Resolves the complete end-to-end lineage graph for a sample inside `experiment`:
 * Sample <-> Analytical Records (HPLC/NMR) <-> Eppendorf Tube <-> Pooled Group <-> Column Fraction Tubes (F1..Fn) <-> Reaction
 */
export function resolveSampleFullLineage(sample, experiment) {
  const lin = sample?.lineage || {};
  const column = experiment?.columnAndYield || {};
  const groups = asArray(column.fractionGroups);
  const allFractions = asArray(column.fractions);
  const fractionPlates = asArray(column.fractionTlcPlates);
  const eppTubes = asArray(column.eppendorfYield?.tubes);
  const crudeTubes = asArray(experiment?.workup?.crudeTubes);
  const analyticsRecords = asArray(experiment?.analytics?.records);

  const pooledGroup = lin.groupId
    ? groups.find((g) => String(g.id) === String(lin.groupId)) || null
    : null;

  const fractionNums = pooledGroup
    ? asArray(pooledGroup.fractionNumbers).map(Number).filter(Number.isFinite)
    : asArray(lin.fractionNumbers).map(Number).filter(Number.isFinite);

  const fractionTubes = allFractions.filter((f) => fractionNums.includes(Number(f.number)));

  // Find any fraction TLC plates that spotted any of these fraction numbers
  const relatedFractionTlcPlates = fractionPlates.filter((plate) => {
    const numsOnPlate = String(plate.spottedFractions || '')
      .match(/\d+/g)
      ?.map(Number);
    return numsOnPlate?.some((n) => fractionNums.includes(n));
  });

  const eppendorfTube = lin.eppendorfTubeId
    ? eppTubes.find((t) => t.id === lin.eppendorfTubeId) || null
    : null;

  const crudeTube = lin.crudeTubeId
    ? crudeTubes.find((t) => t.id === lin.crudeTubeId) || null
    : null;

  const normCode = normalizeSampleCode(sample?.sampleCode);
  const linkedAnalytics = analyticsRecords.filter(
    (rec) =>
      rec.sampleRefId === sample?.id ||
      (normCode && normalizeSampleCode(rec.sampleId) === normCode)
  );

  return {
    sample,
    experiment,
    pooledGroup,
    fractionNumbers: fractionNums,
    fractionTubes,
    relatedFractionTlcPlates,
    eppendorfTube,
    crudeTube,
    linkedAnalytics
  };
}

/**
 * Finds a sample across `experiments` by QR payload, exact sampleCode, or partial code/label search.
 */
export function findSamplesByQuery(experiments = [], rawQuery = '') {
  const all = collectAllUserSamples(experiments);
  const parsedCode = parseSampleLookupQuery(rawQuery);
  if (!parsedCode) return all;

  // Exact sampleCode match takes priority (e.g. direct QR scan!)
  const exact = all.filter((entry) => normalizeSampleCode(entry.sample.sampleCode) === parsedCode);
  if (exact.length > 0) return exact;

  const qLower = parsedCode.toLowerCase();
  return all.filter((entry) => {
    const s = entry.sample;
    return (
      String(s.sampleCode || '').toLowerCase().includes(qLower) ||
      String(s.label || '').toLowerCase().includes(qLower) ||
      String(s.storageLocation || '').toLowerCase().includes(qLower) ||
      String(entry.experiment?.code || '').toLowerCase().includes(qLower)
    );
  });
}

/**
 * WAVE 2 ACCEPTANCE TRACEABILITY FUNCTION:
 * Given ANY analytical record ID or record object (e.g. an HPLC result),
 * traces backward to the exact Sample, exact Pooled Fraction Group, exact Fraction Tubes (F...),
 * and initial Reaction Experiment!
 */
export function traceLineageFromAnalyticalRecord(experiments = [], recordIdOrMatcher) {
  for (const exp of asArray(experiments)) {
    if (!exp || exp.inTrash) continue;
    const records = asArray(exp.analytics?.records);
    const matchedRecord =
      typeof recordIdOrMatcher === 'function'
        ? records.find(recordIdOrMatcher)
        : records.find((r) => r.id === recordIdOrMatcher);

    if (!matchedRecord) continue;

    const normSampleId = normalizeSampleCode(matchedRecord.sampleId);
    const matchedSample = asArray(exp.samples).find(
      (s) =>
        s.id === matchedRecord.sampleRefId ||
        (normSampleId && normalizeSampleCode(s.sampleCode) === normSampleId)
    );

    if (matchedSample) {
      const resolved = resolveSampleFullLineage(matchedSample, exp);
      return {
        analyticalRecord: matchedRecord,
        ...resolved
      };
    }

    return {
      analyticalRecord: matchedRecord,
      sample: null,
      experiment: exp,
      pooledGroup: null,
      fractionNumbers: [],
      fractionTubes: [],
      relatedFractionTlcPlates: [],
      eppendorfTube: null,
      crudeTube: null,
      linkedAnalytics: [matchedRecord]
    };
  }
  return null;
}

/**
 * Validates the dedicated HPLC area (%) input when the user explicitly opts in
 * to updating the reaction's HPLC purity field. Free-text `found` descriptions
 * (e.g. "Rt 5,20 min; area 98,60%") are never scraped with regex.
 */
export function prepareHplcAnalyticsSync({ kind = 'HPLC', syncHplcArea = false, hplcArea = '' } = {}) {
  const shouldSyncHplcArea = kind === 'HPLC' && Boolean(syncHplcArea);
  const areaText = String(hplcArea ?? '').trim();
  const area = Number(areaText.replace(',', '.'));
  if (
    shouldSyncHplcArea &&
    (!/^\d+(?:[.,]\d+)?$/.test(areaText) || !Number.isFinite(area) || area < 0 || area > 100)
  ) {
    throw new Error('Nhập HPLC area% hợp lệ từ 0 đến 100.');
  }
  return {
    shouldSyncHplcArea,
    areaText: shouldSyncHplcArea ? areaText : '',
    areaValue: shouldSyncHplcArea ? area : null
  };
}
