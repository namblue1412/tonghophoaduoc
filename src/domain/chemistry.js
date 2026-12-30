// All physical calculations use g, mL, mol internally. UI values carry explicit units.
export const decimal = (value, fallback = 0) => {
  if (value === '' || value == null) return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  const text = String(value).trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return fallback;
  const number = Number(text);
  return Number.isFinite(number) ? number : fallback;
};
export const massToGrams = (value, unit = 'g') => decimal(value) / (unit === 'mg' ? 1000 : 1);
export const molToDisplay = (mol, unit = 'mol') => mol * (unit === 'mmol' ? 1000 : 1);
export const displayToMol = (value, unit = 'mol') => decimal(value) / (unit === 'mmol' ? 1000 : 1);
export const localDate = (value = new Date()) => {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function solutionMoles({ concentration, concentrationPercent, concUnit, concentrationBasis, actualVolume, mw, density, nFactor }) {
  const c = decimal(concentration ?? concentrationPercent, NaN);
  const volume = decimal(actualVolume, NaN);
  const molecularWeight = decimal(mw);
  if (!Number.isFinite(c) || !Number.isFinite(volume) || c < 0 || volume < 0) return { mol: 0, error: 'Nồng độ/thể tích phải là số không âm.' };
  if (concUnit === 'CM') return { mol: c * volume / 1000 };
  if (concUnit === 'N') {
    const z = decimal(nFactor);
    return z > 0 ? { mol: c * volume / (1000 * z), meq: c * volume } : { mol: 0, error: 'Cần hệ số đương lượng z theo phản ứng.' };
  }
  if (concUnit && concUnit !== 'C%') return { mol: 0, error: 'Đơn vị nồng độ không được hỗ trợ.' };
  if (c > 100 || molecularWeight <= 0) return { mol: 0, error: 'C% cần MW > 0 và nồng độ 0–100%.' };
  if (concentrationBasis === 'w/v') return { mol: volume * c / (100 * molecularWeight) };
  if (concentrationBasis === 'w/w' && decimal(density) > 0) return { mol: volume * decimal(density) * c / (100 * molecularWeight) };
  return { mol: 0, error: 'Chọn % w/w hoặc w/v; w/w cần tỷ trọng.' };
}

// Preserve the actual molarity when changing the concentration unit or % basis.
export function convertConcentration(row, concUnit, concentrationBasis = row.concentrationBasis) {
  const source = solutionMoles({ ...row, actualVolume: '1000' });
  if (source.error) return { error: source.error };
  let concentration = source.mol;
  if (concUnit === 'N') {
    const z = decimal(row.nFactor);
    if (z <= 0) return { error: 'Cần z > 0 để đổi sang normality.' };
    concentration *= z;
  } else if (concUnit === 'C%') {
    const mw = decimal(row.mw), density = concentrationBasis === 'w/w' ? decimal(row.density) : 1;
    if (mw <= 0 || density <= 0 || !['w/w', 'w/v'].includes(concentrationBasis)) return { error: 'Cần MW, cơ sở % và tỷ trọng w/w hợp lệ.' };
    concentration = source.mol * mw / (10 * density);
    if (concentration > 100) return { error: 'Kết quả vượt 100%; kiểm tra MW, tỷ trọng và cơ sở %.' };
  } else if (concUnit !== 'CM') return { error: 'Đơn vị không được hỗ trợ.' };
  return { concentration: String(concentration), concentrationPercent: String(concentration), concUnit, concentrationBasis };
}

export function rowAmount(row, units = { mass: 'g', mole: 'mol' }) {
  if (row.type === 'solvent') return { mol: 0 };
  if (row.type === 'base_acid' || row.amountSource === 'solution') return solutionMoles(row);
  const mw = decimal(row.mw);
  const purity = decimal(row.purity, row.purity === '' || row.purity == null ? 100 : NaN);
  if (!Number.isFinite(purity) || purity < 0 || purity > 100) return { mol: 0, error: 'Độ tinh khiết phải nằm trong 0–100%.' };
  if (mw <= 0) return { mol: 0, error: 'Phân tử lượng phải lớn hơn 0.' };
  const source = row.amountSource || (decimal(row.actualMass) > 0 ? 'mass' : 'volume');
  const amount = decimal(source === 'volume' ? row.actualVolume : row.actualMass, source === 'volume' ? (row.actualVolume === '' ? 0 : NaN) : (row.actualMass === '' ? 0 : NaN));
  const density = decimal(row.density, NaN);
  if (!Number.isFinite(amount)) return { mol: 0, error: 'Lượng nạp không phải số hợp lệ.' };
  if (source === 'volume' && amount > 0 && (!Number.isFinite(density) || density <= 0)) return { mol: 0, error: 'Tính mol từ thể tích cần tỷ trọng > 0.' };
  const mass = source === 'volume' ? (amount === 0 ? 0 : amount * density) : massToGrams(amount, units.mass);
  if (mass < 0) return { mol: 0, error: 'Lượng nạp không được âm.' };
  return { mol: mass * purity / (100 * mw) };
}

export function recalculateReagents(rows = [], units = { mass: 'g', mole: 'mol' }) {
  const active = rows.filter((r) => !['solvent', 'base_acid', 'catalyst'].includes(r.type));
  const reference = active.find((r) => r.isLimiting) || active[0];
  const base = reference ? rowAmount(reference, units).mol : 0;
  return rows.map((r) => {
    const result = rowAmount(r, units);
    const ratio = base > 0 ? result.mol / base : 0;
    return { ...r, isLimiting: r.id === reference?.id, moles: molToDisplay(result.mol, units.mole), eq: ratio, molarRatio: ratio, calculationError: result.error || '' };
  });
}

export function theoreticalMass(limitingMoles, targetMW, units = {}, limitingCoefficient = 1, productCoefficient = 1) {
  const mol = displayToMol(limitingMoles, units.mole);
  const mw = decimal(targetMW);
  const inputCoefficient = decimal(limitingCoefficient);
  const outputCoefficient = decimal(productCoefficient);
  if (mol <= 0 || mw <= 0 || inputCoefficient <= 0 || outputCoefficient <= 0) return 0;
  return mol / inputCoefficient * outputCoefficient * mw * (units.mass === 'mg' ? 1000 : 1);
}

export function weighTubes(tubes = [], kind = 'productMass') {
  return tubes.map((t) => {
    const tare = decimal(t.tareMass, NaN), gross = decimal(t.grossMass, NaN);
    const error = !Number.isFinite(tare) || !Number.isFinite(gross) || tare < 0 || gross < tare;
    const missing = (value) => value == null || String(value).trim() === '';
    const message = missing(t.tareMass) || missing(t.grossMass) ? 'Chưa đủ số cân bì/cả bì; ống này chưa được cộng vào khối lượng.' : 'Cả bì phải ≥ bì; số cân không được âm. Kiểm tra số cân, ống này chưa được cộng vào khối lượng.';
    return { ...t, [kind]: error ? 0 : gross - tare, weighingError: error ? message : '' };
  });
}

export function columnEstimate({ diameterCm, bedHeightCm, voidFraction, rfProduct, rfImpurity, fractionMl, endCV }) {
  const d = decimal(diameterCm), h = decimal(bedHeightCm), epsilon = decimal(voidFraction);
  const rf = decimal(rfProduct), impurity = decimal(rfImpurity), fraction = decimal(fractionMl), cvEnd = decimal(endCV);
  if (d <= 0 || h <= 0 || epsilon <= 0 || epsilon >= 1 || rf <= 0 || rf > 1 || impurity <= 0 || impurity > 1 || fraction <= 0 || cvEnd <= 0) return { error: 'D, L, thể tích phân đoạn, số CV phải >0; 0<ε<1 và 0<Rf≤1.' };
  const bedMl = Math.PI * d * d * h / 4;
  const holdUpMl = bedMl * epsilon;
  return { bedMl, holdUpMl, cvProduct: 1 / rf, cvImpurity: 1 / impurity, deltaCV: Math.abs(1 / rf - 1 / impurity), fractions: Math.ceil(cvEnd * holdUpMl / fraction), collectionMl: cvEnd * holdUpMl };
}

export function rfValue(distance, front) {
  const d = decimal(distance, NaN), f = decimal(front, NaN);
  return Number.isFinite(d) && d >= 0 && f > 0 && d <= f ? d / f : null;
}

/**
 * Distinguishes strictly between empty (''), valid number (including 0), and malformed input.
 */
export function parseStrictDecimal(value) {
  if (value === '' || value == null || (typeof value === 'string' && value.trim() === '')) {
    return { state: 'empty', value: null };
  }
  const num = decimal(value, NaN);
  if (!Number.isFinite(num)) {
    return { state: 'invalid', value: null };
  }
  return { state: 'valid', value: num };
}

/**
 * Validates HPLC Area (%) across read and write paths (UI, CSV, PDF, Reports):
 * - Accepts 0 to 100 inclusive (including 0 / 0,00 when confirmed or backed by HPLC evidence).
 * - Legacy unconfirmed default '0' is treated as unknown (`value: null`), never inferred from product mass.
 * - Out-of-range values (e.g. 105, -1) are NEVER clamped to 100/0; raw text is preserved and `error` is reported.
 */
export function validateHplcAreaValue(rawValue, { isConfirmed = false, hasHplcAnalytics = false } = {}) {
  const text = String(rawValue ?? '').trim();
  if (text === '') {
    return { state: 'empty', value: null, raw: '', error: '' };
  }
  // Strict unsigned/signed decimal check without silent stripping
  const normalized = text.replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
    return {
      state: 'invalid',
      value: null,
      raw: text,
      error: 'HPLC area% không đúng định dạng số (nhập từ 0 đến 100).'
    };
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return {
      state: 'invalid',
      value: null,
      raw: text,
      error: 'HPLC area% phải nằm trong khoảng 0–100% (không tự cắt về 100%).'
    };
  }
  const hasExplicitZeroPrecision = /^0[.,]0+$/.test(text);
  if (num === 0 && !isConfirmed && !hasHplcAnalytics && !hasExplicitZeroPrecision) {
    return { state: 'unconfirmed_zero', value: null, raw: text, error: '' };
  }
  return { state: 'valid', value: num, raw: text, error: '' };
}

/**
 * Computes exact planned reagent mass (without intermediate rounding) from limiting planned moles,
 * target equivalents (Eq), molecular weight (MW), and purity (%).
 */
export function computePlannedReagentMass({
  limitingMol = 0,
  plannedEq = 1,
  mw = '',
  purity = '100',
  massUnit = 'g'
} = {}) {
  const eqParsed = parseStrictDecimal(plannedEq);
  if (eqParsed.state === 'empty') return { plannedMol: 0, plannedMass: '', error: '' };
  if (eqParsed.state === 'invalid' || eqParsed.value < 0) {
    return { plannedMol: 0, plannedMass: '', error: 'Đương lượng (Eq) dự kiến không hợp lệ.' };
  }
  if (!(limitingMol > 0)) {
    return { plannedMol: 0, plannedMass: '', error: '' };
  }
  const mwParsed = parseStrictDecimal(mw);
  if (mwParsed.state !== 'valid' || mwParsed.value <= 0) {
    return {
      plannedMol: limitingMol * eqParsed.value,
      plannedMass: '',
      error: 'Thiếu MW (> 0) để tính khối lượng dự kiến.'
    };
  }
  const purityParsed =
    purity === '' || purity == null ? { state: 'valid', value: 100 } : parseStrictDecimal(purity);
  if (purityParsed.state !== 'valid' || purityParsed.value <= 0 || purityParsed.value > 100) {
    return {
      plannedMol: limitingMol * eqParsed.value,
      plannedMass: '',
      error: 'Độ tinh khiết dự kiến phải nằm trong (0, 100]%.'
    };
  }
  const plannedMol = limitingMol * eqParsed.value;
  const pureGrams = plannedMol * mwParsed.value;
  const grossGrams = pureGrams / (purityParsed.value / 100);
  const displayMass = massUnit === 'mg' ? grossGrams * 1000 : grossGrams;
  return {
    plannedMol,
    plannedMass: String(displayMass),
    error: ''
  };
}

/**
 * Replaces the chemical identity on an existing stoichiometry row (selected by ID).
 * Strictly purges stale MW, formula, CAS, SMILES, lot/label purity, density, concentration,
 * physical state, and old MW-dependent planned masses, then applies the new chemical's properties
 * and recalculates planned mass if applicable.
 */
export function replaceReagentChemical(
  row,
  newChemicalOrName,
  {
    units = { mass: 'g', mole: 'mol' },
    limitingPlannedMol = 0,
    useConfirmedLabelPurity = false
  } = {}
) {
  const chem =
    newChemicalOrName && typeof newChemicalOrName === 'object'
      ? newChemicalOrName
      : { name: String(newChemicalOrName ?? '') };

  const cleanName = String(chem.name ?? '').trim();
  const newMw = chem.mw != null && String(chem.mw).trim() !== '' ? String(chem.mw).trim() : '';
  const newFormula = chem.formula ? String(chem.formula).trim() : '';
  const newCas = chem.cas ? String(chem.cas).trim() : '';
  const newSmiles = chem.smiles ? String(chem.smiles).trim() : '';
  const newSaltForm = chem.saltHydrateForm ? String(chem.saltHydrateForm).trim() : '';
  const newDensity = chem.density != null && String(chem.density).trim() !== '' ? String(chem.density).trim() : '';
  const rawLabelPurity =
    chem.labelPurity != null && String(chem.labelPurity).trim() !== ''
      ? String(chem.labelPurity).trim()
      : '';
  const resolvedPurity =
    useConfirmedLabelPurity && rawLabelPurity && rawLabelPurity !== '100'
      ? rawLabelPurity
      : '100';

  const roleType = chem.type || row?.type || 'reagent';
  const isMediumOrSolvent = roleType === 'solvent' || roleType === 'base_acid';
  const keepLimiting = !isMediumOrSolvent && roleType !== 'catalyst' && Boolean(row?.isLimiting);

  // Preserve intentional planned equivalents / planned solvent volume, NEVER old MW-dependent planned mass!
  const preservedPlannedRatio = isMediumOrSolvent
    ? ''
    : keepLimiting
    ? '1'
    : String(row?.plannedRatio ?? row?.molarRatioInput ?? '').trim();

  const preservedPlannedVolume =
    roleType === 'solvent' ? String(row?.plannedVolume ?? '').trim() : '';

  let nextPlannedMass = '';
  let nextPlannedError = '';
  if (!isMediumOrSolvent) {
    if (keepLimiting && limitingPlannedMol > 0) {
      const calc = computePlannedReagentMass({
        limitingMol: limitingPlannedMol,
        plannedEq: '1',
        mw: newMw,
        purity: resolvedPurity,
        massUnit: units?.mass || 'g'
      });
      nextPlannedMass = calc.plannedMass;
      nextPlannedError = calc.error;
    } else if (preservedPlannedRatio !== '' && limitingPlannedMol > 0) {
      const calc = computePlannedReagentMass({
        limitingMol: limitingPlannedMol,
        plannedEq: preservedPlannedRatio,
        mw: newMw,
        purity: resolvedPurity,
        massUnit: units?.mass || 'g'
      });
      nextPlannedMass = calc.plannedMass;
      nextPlannedError = calc.error;
    } else if (preservedPlannedRatio !== '' && !newMw) {
      nextPlannedError = 'Thiếu MW (> 0) để tính khối lượng dự kiến.';
    }
  }

  const cleaned = {
    id: row?.id || `reagent-${crypto.randomUUID()}`,
    type: roleType,
    name: cleanName,
    formula: newFormula,
    mw: newMw,
    cas: newCas,
    smiles: newSmiles,
    ...(newSaltForm ? { saltHydrateForm: newSaltForm } : {}),
    ...(chem.id ? { chemicalId: chem.id } : {}),
    ...(chem.lotNumber ? { lotNumber: String(chem.lotNumber).trim() } : {}),
    ...(rawLabelPurity && rawLabelPurity !== '100' ? { labelPurity: rawLabelPurity } : {}),
    ...(chem.sourceSampleRef ? { sourceSampleRef: structuredClone(chem.sourceSampleRef) } : {}),
    ...(chem.id || newCas || newSmiles || chem.lotNumber
      ? {
          chemicalSnapshot: {
            chemicalId: chem.id || null,
            name: cleanName,
            formula: newFormula,
            mw: newMw,
            cas: newCas,
            smiles: newSmiles,
            saltHydrateForm: newSaltForm,
            lotNumber: chem.lotNumber || '',
            labelPurity: rawLabelPurity || '100'
          }
        }
      : {}),
    purity: resolvedPurity,
    isLimiting: keepLimiting,
    ...(row?.stoichCoefficient != null && row?.stoichCoefficient !== '' && !isMediumOrSolvent
      ? { stoichCoefficient: row.stoichCoefficient }
      : {}),
    isLiquid: Boolean(newDensity),
    plannedRatio: preservedPlannedRatio,
    plannedMass: nextPlannedMass,
    plannedVolume: preservedPlannedVolume,
    plannedMassUnit: units?.mass || 'g',
    ...(nextPlannedError ? { plannedError: nextPlannedError } : {}),
    theoMass: nextPlannedMass,
    // Reset all measured & old substance-specific fields
    actualMass: '',
    actualVolume: '',
    density: '',
    notes: '',
    moles: 0,
    eq: 0,
    molarRatio: 0,
    calculationError: ''
  };

  if (isMediumOrSolvent) {
    cleaned.concUnit = chem.concUnit || (roleType === 'base_acid' ? 'CM' : 'C%');
    cleaned.concentration = chem.concentration != null ? String(chem.concentration) : '';
    cleaned.concentrationPercent = chem.concentrationPercent != null ? String(chem.concentrationPercent) : '';
    cleaned.concentrationBasis = chem.concentrationBasis || '';
    cleaned.nFactor = chem.nFactor != null ? String(chem.nFactor) : '';
  }

  return cleaned;
}
