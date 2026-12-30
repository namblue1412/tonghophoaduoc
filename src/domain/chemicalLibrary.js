import { asArray, deriveExperiment } from './experiment.js';
import {
  computePlannedReagentMass,
  decimal,
  displayToMol,
  localDate,
  massToGrams,
  molToDisplay,
  parseStrictDecimal
} from './chemistry.js';

export const CHEM_LIBRARY_STORAGE_PREFIX = 'medchem_chem_library_v3';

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

export function getChemicalLibraryStorageKey(uid) {
  return `${CHEM_LIBRARY_STORAGE_PREFIX}:${String(uid || '').trim()}`;
}

export function readChemicalLibrary(uid, explicitStorage) {
  if (!uid) return [];
  const storage = resolveStorage(explicitStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(getChemicalLibraryStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((c) => c && c.id && c.name) : [];
  } catch {
    return [];
  }
}

export function writeChemicalLibrary(uid, entries = [], explicitStorage) {
  if (!uid) return [];
  const safe = asArray(entries);
  const storage = resolveStorage(explicitStorage);
  if (storage) {
    try {
      storage.setItem(getChemicalLibraryStorageKey(uid), JSON.stringify(safe));
    } catch {}
  }
  return safe;
}

export function createChemicalLibraryEntry(input = {}, nowIso = new Date().toISOString()) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Tên hóa chất không được để trống.');
  const mwText = input.mw != null && String(input.mw).trim() !== '' ? String(input.mw).trim() : '';
  if (mwText !== '') {
    const mwCheck = parseStrictDecimal(mwText);
    if (mwCheck.state !== 'valid' || mwCheck.value <= 0) {
      throw new Error('Phân tử lượng (MW) trong thư viện phải là số > 0.');
    }
  }

  const aliases = Array.isArray(input.aliases)
    ? input.aliases.map((a) => String(a || '').trim()).filter(Boolean)
    : String(input.aliases || '')
        .split(/[,;]+/)
        .map((a) => a.trim())
        .filter(Boolean);

  return {
    id: input.id || `chem-${crypto.randomUUID()}`,
    name,
    aliases,
    internalCode: String(input.internalCode || '').trim(),
    formula: String(input.formula || '').trim(),
    mw: mwText,
    cas: String(input.cas || '').trim(),
    smiles: String(input.smiles || '').trim(),
    saltHydrateForm: String(input.saltHydrateForm || '').trim(),
    defaultType: input.defaultType || 'reagent',
    density: input.density != null && String(input.density).trim() !== '' ? String(input.density).trim() : '',
    lots: asArray(input.lots).map((lot) => ({
      lotId: lot.lotId || `lot-${crypto.randomUUID()}`,
      lotNumber: String(lot.lotNumber || '').trim(),
      supplier: String(lot.supplier || '').trim(),
      labelPurity: String(lot.labelPurity || '100').trim(),
      availableAmount: String(lot.availableAmount ?? '').trim(),
      unit: lot.unit || 'g',
      sdsUrl: String(lot.sdsUrl || '').trim()
    })),
    synthesizedFrom: input.synthesizedFrom ? structuredClone(input.synthesizedFrom) : null,
    notes: String(input.notes || '').trim(),
    createdAt: input.createdAt || nowIso,
    updatedAt: nowIso
  };
}

/**
 * Searches personal chemical library by name, alias, CAS, internalCode, or molecular formula.
 * Flags `isAmbiguousExactName: true` when >1 entry shares the same normalized name/alias
 * (e.g. anhydrous vs monohydrate, or 2 self-synthesized batches) so UI forces explicit user choice!
 */
export function searchChemicalLibrary(library = [], rawQuery = '') {
  const q = String(rawQuery || '').trim().toLowerCase();
  const list = asArray(library);
  if (!q) {
    return { matches: list, exactMatches: [], isAmbiguousExactName: false };
  }

  const matches = list.filter((entry) => {
    const haystacks = [
      entry.name,
      entry.internalCode,
      entry.formula,
      entry.cas,
      entry.saltHydrateForm,
      entry.synthesizedFrom?.sampleCode,
      ...asArray(entry.aliases)
    ]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());
    return haystacks.some((h) => h.includes(q));
  });

  const exactMatches = matches.filter((entry) => {
    const exactTokens = [entry.name, entry.internalCode, entry.cas, ...asArray(entry.aliases)]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase());
    return exactTokens.includes(q);
  });

  return {
    matches,
    exactMatches,
    isAmbiguousExactName: exactMatches.length > 1
  };
}

/**
 * Extracts unique candidate chemicals from past experiments so the chemist can selectively save them to their library.
 */
export function extractCandidateChemicalsFromExperiments(experiments = [], existingLibrary = []) {
  const existingKeys = new Set(
    asArray(existingLibrary).map(
      (c) => `${String(c.name).trim().toLowerCase()}|${String(c.mw || '').trim()}|${String(c.saltHydrateForm || '').trim().toLowerCase()}`
    )
  );
  const foundMap = new Map();

  for (const exp of asArray(experiments)) {
    if (!exp || exp.inTrash) continue;
    for (const row of asArray(exp.stoichiometry)) {
      const name = String(row.name || '').trim();
      if (!name || /^(Chất tham gia|Thuốc thử|Xúc tác)\s*\d*$/i.test(name)) continue;
      const mw = String(row.mw || '').trim();
      const key = `${name.toLowerCase()}|${mw}|${String(row.saltHydrateForm || '').trim().toLowerCase()}`;
      if (existingKeys.has(key) || foundMap.has(key)) continue;
      foundMap.set(key, {
        key,
        name,
        formula: String(row.formula || '').trim(),
        mw,
        cas: String(row.cas || '').trim(),
        smiles: String(row.smiles || '').trim(),
        defaultType: row.type || 'reagent',
        density: String(row.density || '').trim(),
        sourceExperimentCode: exp.code || ''
      });
    }
  }

  return [...foundMap.values()];
}

/**
 * Previews & executes merging two duplicate library entries without altering historical experiment snapshots.
 */
export function previewMergeChemicalEntries(primary, secondary) {
  if (!primary || !secondary || primary.id === secondary.id) {
    throw new Error('Chọn hai mục hóa chất khác nhau để hợp nhất.');
  }
  const mergedAliases = [
    ...new Set([
      ...asArray(primary.aliases),
      ...asArray(secondary.aliases),
      ...(secondary.name !== primary.name ? [secondary.name] : [])
    ])
  ];
  const mergedLots = [...asArray(primary.lots), ...asArray(secondary.lots)];
  const merged = {
    ...primary,
    aliases: mergedAliases,
    formula: primary.formula || secondary.formula || '',
    mw: primary.mw || secondary.mw || '',
    cas: primary.cas || secondary.cas || '',
    smiles: primary.smiles || secondary.smiles || '',
    saltHydrateForm: primary.saltHydrateForm || secondary.saltHydrateForm || '',
    density: primary.density || secondary.density || '',
    lots: mergedLots,
    updatedAt: new Date().toISOString()
  };

  return {
    primaryId: primary.id,
    removedSecondaryId: secondary.id,
    conflicts: [
      ...(primary.mw && secondary.mw && primary.mw !== secondary.mw
        ? [`MW khác nhau: giữ ${primary.mw} (bỏ ${secondary.mw})`]
        : []),
      ...(primary.cas && secondary.cas && primary.cas !== secondary.cas
        ? [`CAS khác nhau: giữ ${primary.cas} (bỏ ${secondary.cas})`]
        : [])
    ],
    merged
  };
}

/**
 * Registers a self-synthesized product / sample into the Personal Chemical Library
 * so it can be chosen as a Starting Material in downstream multi-step synthesis (`P1 #19`).
 */
export function registerSynthesizedProductToLibrary({
  experiment,
  sample = null,
  customName = '',
  aliases = [],
  lotNumber = '',
  nowIso = new Date().toISOString()
} = {}) {
  if (!experiment || !experiment.id) {
    throw new Error('Cần chọn phản ứng nguồn của sản phẩm tự tổng hợp.');
  }
  const target = experiment.targetMolecule || {};
  const name =
    String(customName || '').trim() ||
    String(target.name || '').trim() ||
    String(sample?.label || '').trim() ||
    `Sản phẩm ${experiment.code}`;

  const availableMass =
    sample?.remainingAmount != null && String(sample.remainingAmount).trim() !== ''
      ? String(sample.remainingAmount).trim()
      : experiment.columnAndYield?.eppendorfYield?.productMass > 0
      ? String(Number(Number(experiment.columnAndYield.eppendorfYield.productMass).toFixed(6)))
      : '';

  const unit = sample?.amountUnit || experiment.units?.mass || 'g';
  const resolvedLot =
    String(lotNumber || '').trim() ||
    sample?.sampleCode ||
    `${experiment.code || 'LOT'}-SPC`;

  return createChemicalLibraryEntry(
    {
      name,
      aliases: [...asArray(aliases), ...(sample?.sampleCode ? [sample.sampleCode] : [])],
      internalCode: sample?.sampleCode || experiment.code || '',
      formula: target.molecularFormula || '',
      mw: target.molecularWeight && target.molecularWeight !== '0' ? String(target.molecularWeight) : '',
      smiles: target.smiles || '',
      defaultType: 'starting_material',
      lots: [
        {
          lotNumber: resolvedLot,
          supplier: `Tự tổng hợp (${experiment.code})`,
          labelPurity: '100',
          availableAmount: availableMass,
          unit
        }
      ],
      synthesizedFrom: {
        experimentId: experiment.id,
        experimentCode: experiment.code || '',
        experimentTitle: experiment.title || '',
        sampleId: sample?.id || null,
        sampleCode: sample?.sampleCode || ''
      }
    },
    nowIso
  );
}

/**
 * Tracks intermediate sample consumption when a downstream reaction records an ACTUAL weighed mass (`P1 #19`).
 * - Planning alone (`actualMass === ''`) deducts ZERO inventory!
 * - Idempotent by `(consumerExperimentId, consumerRowId)` / `operationId`: retrying or editing the weight updates
 *   that consumer's exact ledger entry instead of deducting twice!
 * - Warns (`exceedsAvailable: true`) if total consumed exceeds `initialAmount`.
 */
export function computeSampleConsumptionLedger(
  sample,
  {
    consumerExperimentId,
    consumerExperimentCode = '',
    consumerRowId = 'row-sm',
    actualMass = '',
    actualMassUnit = 'g',
    operationId = '',
    nowIso = new Date().toISOString()
  } = {}
) {
  if (!sample) throw new Error('Không tìm thấy mẫu nguồn.');
  const existingLedger = asArray(sample.consumptionLedger);

  // Duplicate operationId retry is an exact no-op
  if (operationId && existingLedger.some((entry) => entry.operationId === operationId)) {
    return {
      updatedSample: sample,
      deductedInSampleUnit: 0,
      exceedsAvailable: Boolean(sample.exceedsAvailable),
      warning: ''
    };
  }

  const sampleUnit = sample.amountUnit || 'g';
  const parsedActual = parseStrictDecimal(actualMass);

  // Planning only (blank actualMass) -> remove any prior ledger entry for this consumer row, zero deduction
  const filteredLedger = existingLedger.filter(
    (entry) => !(entry.consumerExperimentId === consumerExperimentId && entry.consumerRowId === consumerRowId)
  );

  let nextLedger = filteredLedger;
  let thisUsedInSampleUnit = 0;

  if (parsedActual.state === 'valid' && parsedActual.value > 0) {
    const usedGrams = massToGrams(parsedActual.value, actualMassUnit);
    thisUsedInSampleUnit = sampleUnit === 'mg' ? usedGrams * 1000 : usedGrams;
    nextLedger = [
      ...filteredLedger,
      {
        operationId: operationId || `consume-${crypto.randomUUID()}`,
        consumerExperimentId,
        consumerExperimentCode,
        consumerRowId,
        amountInSampleUnit: thisUsedInSampleUnit,
        unit: sampleUnit,
        updatedAt: nowIso
      }
    ];
  }

  const totalUsed = nextLedger.reduce((sum, e) => sum + (Number(e.amountInSampleUnit) || 0), 0);
  const initialParsed = parseStrictDecimal(sample.initialAmount);
  if (initialParsed.state !== 'valid') {
    return {
      updatedSample: {
        ...sample,
        consumptionLedger: nextLedger,
        totalConsumedAmount: String(Number(totalUsed.toFixed(6))),
        updatedAt: nowIso
      },
      deductedInSampleUnit: thisUsedInSampleUnit,
      exceedsAvailable: false,
      warning: ''
    };
  }

  const rawRemaining = initialParsed.value - totalUsed;
  const exceedsAvailable = rawRemaining < -1e-9;
  const clampedRemaining = Math.max(0, Number(rawRemaining.toFixed(6)));

  return {
    updatedSample: {
      ...sample,
      consumptionLedger: nextLedger,
      totalConsumedAmount: String(Number(totalUsed.toFixed(6))),
      remainingAmount: String(clampedRemaining),
      exceedsAvailable,
      updatedAt: nowIso
    },
    deductedInSampleUnit: thisUsedInSampleUnit,
    exceedsAvailable,
    warning: exceedsAvailable
      ? `Lượng sử dụng (${Number(totalUsed.toFixed(5))} ${sampleUnit}) vượt quá lượng mẫu ban đầu (${initialParsed.value} ${sampleUnit}) của ${sample.sampleCode}!`
      : ''
  };
}

// ============================================================================
// P1 #13 — BATCH REAGENT PREPARATION AGGREGATOR (Across Series / Selected Runs)
// ============================================================================

/**
 * Aggregates required chemicals across multiple runs:
 * - Groups strictly by (name + formula + mw + role + purity + concentration + compatible physical domain: mass vs volume).
 * - NEVER adds `g` and `mL` together when density (`d`) is missing!
 * - Separates `plannedTotal` vs `actualTotal`, and computes optional `overagePercent` separately.
 */
export function aggregateBatchReagentPreparation(
  experiments = [],
  { displayMassUnit = 'mg', overagePercent = '' } = {}
) {
  const overageParsed = parseStrictDecimal(overagePercent);
  const validOverage =
    overageParsed.state === 'valid' && overageParsed.value >= 0 ? overageParsed.value : null;

  const buckets = new Map();

  for (const exp of asArray(experiments)) {
    if (!exp || exp.inTrash) continue;
    const expMassUnit = exp.units?.mass || 'g';

    for (const row of asArray(exp.stoichiometry)) {
      const name = String(row.name || '').trim();
      if (!name) continue;

      const purity = String(row.purity ?? '100').trim() || '100';
      const concLabel =
        row.type === 'base_acid' || row.concentration || row.concentrationPercent
          ? `${row.concentration || row.concentrationPercent || ''}${row.concUnit || ''}${
              row.concentrationBasis ? ` (${row.concentrationBasis})` : ''
            }`.trim()
          : '';

      const plannedMassP = parseStrictDecimal(row.plannedMass || row.theoMass);
      const actualMassP = parseStrictDecimal(row.actualMass);
      const plannedVolP = parseStrictDecimal(row.plannedVolume);
      const actualVolP = parseStrictDecimal(row.actualVolume);
      const densityP = parseStrictDecimal(row.density);

      const hasMass =
        (plannedMassP.state === 'valid' && plannedMassP.value > 0) ||
        (actualMassP.state === 'valid' && actualMassP.value > 0);
      const hasVolume =
        (plannedVolP.state === 'valid' && plannedVolP.value > 0) ||
        (actualVolP.state === 'valid' && actualVolP.value > 0);

      const registerContribution = (domain, plannedBase, actualBase) => {
        const key = [
          name.toLowerCase(),
          String(row.formula || '').trim().toLowerCase(),
          String(row.mw || '').trim(),
          row.type || 'reagent',
          purity,
          concLabel.toLowerCase(),
          domain
        ].join('|');

        if (!buckets.has(key)) {
          buckets.set(key, {
            key,
            name,
            formula: row.formula || '',
            mw: row.mw || '',
            type: row.type || 'reagent',
            purity,
            concLabel,
            domain, // 'mass' | 'volume'
            unit: domain === 'mass' ? displayMassUnit : 'mL',
            plannedSumBase: 0, // grams for 'mass', mL for 'volume'
            actualSumBase: 0,
            perRunBreakdown: []
          });
        }
        const b = buckets.get(key);
        b.plannedSumBase += plannedBase;
        b.actualSumBase += actualBase;
        b.perRunBreakdown.push({
          experimentId: exp.id,
          code: exp.code || '',
          planned: domain === 'mass' && displayMassUnit === 'mg' ? plannedBase * 1000 : plannedBase,
          actual: domain === 'mass' && displayMassUnit === 'mg' ? actualBase * 1000 : actualBase
        });
      };

      if (row.type === 'solvent' || row.type === 'base_acid') {
        const pVol = plannedVolP.state === 'valid' ? plannedVolP.value : 0;
        const aVol = actualVolP.state === 'valid' ? actualVolP.value : 0;
        if (pVol > 0 || aVol > 0 || !hasMass) {
          registerContribution('volume', pVol, aVol);
        }
        if (hasMass) {
          const pGrams =
            plannedMassP.state === 'valid'
              ? massToGrams(plannedMassP.value, row.plannedMassUnit || expMassUnit)
              : 0;
          const aGrams = actualMassP.state === 'valid' ? massToGrams(actualMassP.value, expMassUnit) : 0;
          registerContribution('mass', pGrams, aGrams);
        }
      } else if (hasVolume && !hasMass && !(densityP.state === 'valid' && densityP.value > 0)) {
        // Liquid without density d: MUST NOT convert or add into grams! Keep strictly in mL domain.
        const pVol = plannedVolP.state === 'valid' ? plannedVolP.value : 0;
        const aVol = actualVolP.state === 'valid' ? actualVolP.value : 0;
        registerContribution('volume', pVol, aVol);
      } else {
        const pGrams =
          plannedMassP.state === 'valid'
            ? massToGrams(plannedMassP.value, row.plannedMassUnit || expMassUnit)
            : plannedVolP.state === 'valid' && densityP.state === 'valid' && densityP.value > 0
            ? plannedVolP.value * densityP.value
            : 0;
        const aGrams =
          actualMassP.state === 'valid'
            ? massToGrams(actualMassP.value, expMassUnit)
            : actualVolP.state === 'valid' && densityP.state === 'valid' && densityP.value > 0
            ? actualVolP.value * densityP.value
            : 0;
        registerContribution('mass', pGrams, aGrams);
      }
    }
  }

  const items = [...buckets.values()].map((b) => {
    const scale = b.domain === 'mass' && displayMassUnit === 'mg' ? 1000 : 1;
    const plannedTotal = b.plannedSumBase * scale;
    const actualTotal = b.actualSumBase * scale;
    const overageExtra = validOverage != null ? (plannedTotal * validOverage) / 100 : null;
    const totalWithOverage = overageExtra != null ? plannedTotal + overageExtra : null;

    return {
      ...b,
      plannedTotal,
      actualTotal,
      overagePercent: validOverage,
      overageExtra,
      totalWithOverage
    };
  });

  return {
    runCount: asArray(experiments).filter((e) => e && !e.inTrash).length,
    overagePercent: validOverage,
    items
  };
}

// ============================================================================
// P1 #14 — SCALE-UP & SCALE-DOWN NEW PLANNED DRAFT GENERATOR
// ============================================================================

/**
 * Generates a brand-new scaled planned experiment draft from `sourceExperiment` without mutating `sourceExperiment`.
 * - Scales planned limiting moles by `scaleFactor = targetScale / sourceScale`.
 * - Recalculates planned amounts for reactants/catalysts by Eq & purity, and scales solvent/solution planned volumes
 *   when `keepConcentration === true`.
 * - NEVER multiplies temperature, stirring speed (rpm), planned time, or historical measured weights/results!
 */
export function buildScaledExperimentDraft(
  sourceExperiment,
  {
    sourceScale = '',
    targetScale = '',
    scaleUnit = '', // 'mg' | 'g' | 'mmol' | 'mol'
    keepConcentration = true,
    newCode = '',
    newTitle = '',
    user = null,
    nowIso = new Date().toISOString()
  } = {}
) {
  if (!sourceExperiment) throw new Error('Chọn phản ứng gốc để tính đổi quy mô.');
  const units = sourceExperiment.units || { mass: 'g', mole: 'mol' };
  const stoich = asArray(sourceExperiment.stoichiometry);
  const active = stoich.filter((r) => !['solvent', 'base_acid', 'catalyst'].includes(r.type));
  const limiting = active.find((r) => r.isLimiting) || active[0];
  if (!limiting) throw new Error('Phản ứng gốc chưa có chất giới hạn để làm mốc đổi quy mô.');

  const srcParsed = parseStrictDecimal(sourceScale);
  const dstParsed = parseStrictDecimal(targetScale);
  if (srcParsed.state !== 'valid' || srcParsed.value <= 0 || dstParsed.state !== 'valid' || dstParsed.value <= 0) {
    throw new Error('Nhập quy mô nguồn và quy mô đích lớn hơn 0.');
  }

  const scaleFactor = dstParsed.value / srcParsed.value;
  const effectiveUnit = scaleUnit || units.mass || 'g';

  // Determine target limiting moles in `mol`
  let targetLimitingMol = 0;
  const limMw = parseStrictDecimal(limiting.mw);
  const limPurity =
    limiting.purity === '' || limiting.purity == null
      ? { state: 'valid', value: 100 }
      : parseStrictDecimal(limiting.purity);

  if (effectiveUnit === 'mol' || effectiveUnit === 'mmol') {
    targetLimitingMol = displayToMol(dstParsed.value, effectiveUnit);
  } else if (limMw.state === 'valid' && limMw.value > 0 && limPurity.state === 'valid' && limPurity.value > 0) {
    const targetGrams = massToGrams(dstParsed.value, effectiveUnit);
    targetLimitingMol = (targetGrams * (limPurity.value / 100)) / limMw.value;
  }

  const missingDataWarnings = [];
  if (!(targetLimitingMol > 0)) {
    missingDataWarnings.push(`Chất giới hạn "${limiting.name}" thiếu MW hợp lệ nên chưa tính được khối lượng theo Eq.`);
  }

  const scaledStoich = stoich.map((row) => {
    const isLim = row.id === limiting.id;
    const isSolventOrMedium = row.type === 'solvent' || row.type === 'base_acid';
    const rowPurity = String(row.purity || '100').trim() || '100';

    if (isSolventOrMedium) {
      const baseVol = parseStrictDecimal(row.plannedVolume || row.actualVolume);
      const nextPlannedVol =
        keepConcentration && baseVol.state === 'valid' && baseVol.value > 0
          ? String(baseVol.value * scaleFactor)
          : '';
      if (keepConcentration && baseVol.state !== 'valid') {
        missingDataWarnings.push(`Dung môi/dung dịch "${row.name}" chưa có thể tích gốc để quy đổi giữ nồng độ.`);
      }
      return {
        id: `reagent-${crypto.randomUUID()}`,
        type: row.type,
        name: row.name || '',
        formula: row.formula || '',
        mw: row.mw != null ? String(row.mw) : '',
        purity: '100',
        concUnit: row.concUnit || (row.type === 'base_acid' ? 'CM' : 'C%'),
        concentration: row.concentration != null ? String(row.concentration) : '',
        concentrationPercent: row.concentrationPercent != null ? String(row.concentrationPercent) : '',
        concentrationBasis: row.concentrationBasis || '',
        nFactor: row.nFactor != null ? String(row.nFactor) : '',
        isLimiting: false,
        plannedRatio: '',
        plannedMass: '',
        plannedVolume: nextPlannedVol,
        plannedMassUnit: units.mass,
        theoMass: '',
        actualMass: '',
        actualVolume: '',
        density: '',
        notes: '',
        moles: 0,
        eq: 0,
        molarRatio: 0
      };
    }

    const eqSource = isLim
      ? '1'
      : String(
          row.plannedRatio ??
            row.molarRatioInput ??
            (decimal(row.eq) > 0 ? row.eq : '')
        ).trim();

    let nextPlannedMass = '';
    let plannedError = '';
    if (eqSource !== '' && targetLimitingMol > 0) {
      const calc = computePlannedReagentMass({
        limitingMol: targetLimitingMol,
        plannedEq: eqSource,
        mw: row.mw,
        purity: rowPurity,
        massUnit: units.mass
      });
      nextPlannedMass = calc.plannedMass;
      plannedError = calc.error;
      if (calc.error) missingDataWarnings.push(`${row.name}: ${calc.error}`);
    } else if (!isLim && eqSource === '') {
      missingDataWarnings.push(`${row.name}: thiếu đương lượng (Eq) nên để trống khối lượng dự kiến.`);
    }

    return {
      id: `reagent-${crypto.randomUUID()}`,
      type: row.type || 'reagent',
      name: row.name || '',
      formula: row.formula || '',
      mw: row.mw != null ? String(row.mw) : '',
      cas: row.cas || '',
      smiles: row.smiles || '',
      purity: rowPurity,
      isLimiting: isLim,
      ...(row.stoichCoefficient != null && row.stoichCoefficient !== ''
        ? { stoichCoefficient: row.stoichCoefficient }
        : {}),
      plannedRatio: eqSource,
      plannedMass: nextPlannedMass,
      plannedMoles: isLim && targetLimitingMol > 0 ? String(molToDisplay(targetLimitingMol, units.mole)) : '',
      plannedVolume: '',
      plannedMassUnit: units.mass,
      ...(plannedError ? { plannedError } : {}),
      theoMass: nextPlannedMass,
      // Strictly empty measured fields!
      actualMass: '',
      actualVolume: '',
      density: '',
      notes: '',
      moles: 0,
      eq: 0,
      molarRatio: 0
    };
  });

  const equipmentReminder =
    scaleFactor > 1.5
      ? `Scale-up ${Number(scaleFactor.toFixed(4))}×: Kiểm tra lại dung tích bình cầu, phễu chiết, khả năng thoát nhiệt và công suất khuấy từ trước khi nạp liệu!`
      : scaleFactor < 0.7
      ? `Scale-down ${Number(scaleFactor.toFixed(4))}×: Kiểm tra bình cầu vi lượng/ống phản ứng nhỏ và giới hạn sai số cân phân tích.`
      : 'Kiểm tra lại dung tích dụng cụ phù hợp quy mô mới.';

  const draftExperiment = deriveExperiment({
    id: `EXP-${crypto.randomUUID()}`,
    code: String(newCode || `${sourceExperiment.code || 'SYN'}-SCALE`).trim(),
    title: String(newTitle || `${sourceExperiment.title || 'Phản ứng'} (Quy mô ${dstParsed.value} ${effectiveUnit})`).trim(),
    projectId: sourceExperiment.projectId || '',
    projectName: sourceExperiment.projectName || '',
    seriesId: sourceExperiment.seriesId || '',
    seriesName: sourceExperiment.seriesName || '',
    conditionLabel: `Đổi quy mô ${Number(scaleFactor.toFixed(4))}× (${dstParsed.value} ${effectiveUnit})`,
    scaledFrom: {
      sourceExperimentId: sourceExperiment.id,
      sourceCode: sourceExperiment.code || '',
      scaleFactor,
      sourceScale: String(sourceScale),
      targetScale: String(targetScale),
      scaleUnit: effectiveUnit,
      keepConcentration
    },
    equipmentCheckReminder: equipmentReminder,
    pinned: false,
    archived: false,
    nextAction: '',
    checkpoints: [],
    quickNotes: [],
    samples: [],
    analytics: { records: [] },
    reportProducts: [],
    date: localDate(),
    researcher: user?.displayName || sourceExperiment.researcher || 'Nghiên cứu viên',
    labRoom: sourceExperiment.labRoom || 'Phòng Thí Nghiệm Hóa Dược',
    creatorId: user?.uid || sourceExperiment.creatorId || null,
    creatorEmail: user?.email || sourceExperiment.creatorEmail || null,
    creatorName: user?.displayName || user?.email || 'Nghiên cứu viên',
    status: 'draft',
    inTrash: false,
    revision: 0,
    units: structuredClone(units),
    targetMolecule: {
      name: sourceExperiment.targetMolecule?.name || 'Sản phẩm mục tiêu',
      molecularFormula: sourceExperiment.targetMolecule?.molecularFormula || '',
      molecularWeight: sourceExperiment.targetMolecule?.molecularWeight ?? '',
      smiles: sourceExperiment.targetMolecule?.smiles || '',
      ...(sourceExperiment.targetMolecule?.stoichCoefficient
        ? { stoichCoefficient: sourceExperiment.targetMolecule.stoichCoefficient }
        : {}),
      appearance: ''
    },
    equipment: asArray(sourceExperiment.equipment).map((eq) => ({
      id: `eq-${crypto.randomUUID()}`,
      name: eq.name || 'Dụng cụ',
      quantity: Number(eq.quantity) || 1,
      checked: false,
      notes: eq.notes || ''
    })),
    stoichiometry: scaledStoich,
    // NEVER scale temperature, reaction time, or rpm!
    reactionTimer: {
      status: 'idle',
      totalSeconds: 0,
      lastStartTime: null,
      temperature: sourceExperiment.reactionTimer?.temperature || 'Khuấy nhiệt độ phòng (RT)',
      stirringSpeed: sourceExperiment.reactionTimer?.stirringSpeed || '600 rpm',
      intervals: []
    },
    tlcTimeline: [],
    workup: {
      quenching: sourceExperiment.workup?.quenching || '',
      extractionSolvent: sourceExperiment.workup?.extractionSolvent || '',
      washing: sourceExperiment.workup?.washing || '',
      dryingAgent: sourceExperiment.workup?.dryingAgent || 'Na2SO4 khan',
      rotavaporTemp: sourceExperiment.workup?.rotavaporTemp || '40°C',
      rotavaporPressure: sourceExperiment.workup?.rotavaporPressure || '',
      residueAppearance: '',
      crudeTubes: [{ id: 'crude-tube-1', label: 'Ống 1', tareMass: '', grossMass: '', crudeMass: 0 }],
      crudeTareMass: '',
      crudeGrossMass: '',
      crudeMass: 0,
      crudeMassSource: 'tubes',
      workupNotes: ''
    },
    columnAndYield: {
      columnParams: structuredClone(sourceExperiment.columnAndYield?.columnParams || {}),
      totalFractions: 10,
      fractions: Array.from({ length: 10 }, (_, i) => ({
        number: i + 1,
        tlcChecked: false,
        spotPattern: 'empty',
        group: null,
        note: ''
      })),
      fractionGroups: [],
      fractionTlcPlates: [],
      eppendorfYield: {
        tubes: [{ id: 'tube-1', label: 'Ống 1', tag: 'spc', tareMass: '', grossMass: '', productMass: 0 }],
        tubeTareMass: '',
        tubeGrossMass: '',
        productMass: 0,
        byproductMass: 0,
        targetMW:
          sourceExperiment.targetMolecule?.molecularWeight &&
          sourceExperiment.targetMolecule.molecularWeight !== '0'
            ? String(sourceExperiment.targetMolecule.molecularWeight)
            : '',
        theoreticalYield: 0,
        yieldPercent: 0,
        purityHplc: '',
        hplcConfirmed: false,
        assayMassPercent: '',
        meltingPoint: '',
        productAppearance: '',
        fractionTlcImages: []
      }
    },
    createdAt: nowIso,
    updatedAt: nowIso
  });

  return {
    scaleFactor,
    targetLimitingMol,
    equipmentReminder,
    missingDataWarnings,
    experiment: draftExperiment
  };
}
