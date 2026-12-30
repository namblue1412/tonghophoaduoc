import { asArray, deriveExperiment } from './experiment.js';
import {
  computePlannedReagentMass,
  displayToMol,
  localDate,
  massToGrams,
  molToDisplay,
  parseStrictDecimal,
  replaceReagentChemical
} from './chemistry.js';
import { DEFAULT_TEMPLATE_SECTIONS } from './protocolTemplates.js';
import { aggregateBatchReagentPreparation } from './chemicalLibrary.js';

export const MAX_MATRIX_RUNS = 24;

/**
 * Generates sequential run codes preserving leading zeros (e.g. `D1-01..D1-04`, `D1-09 -> D1-10`)
 * or alphabetic suffixes (`D1-A..D1-D`).
 */
export function generateMatrixRunCodes({
  prefix = 'D1-',
  startCodeOrNumber = '01',
  count = 4,
  numberingMode = 'numeric' // 'numeric' | 'alpha'
} = {}) {
  const n = Math.max(1, Math.min(MAX_MATRIX_RUNS, Math.floor(Number(count) || 1)));
  const cleanPrefix = String(prefix ?? '');

  if (numberingMode === 'alpha') {
    const startChar = String(startCodeOrNumber || 'A').trim().toUpperCase().charCodeAt(0) || 65;
    const baseIdx = startChar >= 65 && startChar <= 90 ? startChar - 65 : 0;
    return Array.from({ length: n }, (_, idx) => {
      const offset = baseIdx + idx;
      const letter =
        offset < 26
          ? String.fromCharCode(65 + offset)
          : `${String.fromCharCode(65 + Math.floor(offset / 26) - 1)}${String.fromCharCode(65 + (offset % 26))}`;
      return `${cleanPrefix}${letter}`;
    });
  }

  // Extract trailing digits and pad width from `startCodeOrNumber` (or from `prefix` if user typed `D1-09` into prefix)
  const strStart = String(startCodeOrNumber ?? '01').trim();
  const digitMatch = strStart.match(/^(\d+)$/);
  const startNum = digitMatch ? Number(digitMatch[1]) : Math.max(1, parseInt(strStart, 10) || 1);
  const padWidth = digitMatch ? digitMatch[1].length : 2;

  return Array.from({ length: n }, (_, idx) => {
    const current = startNum + idx;
    const formatted = String(current).padStart(padWidth, '0');
    return `${cleanPrefix}${formatted}`;
  });
}

/**
 * Parses a convenience starting code like `"D1-01"` or `"D1-09"` into `{ prefix: "D1-", startToken: "01" }`.
 */
export function splitStartingRunCode(fullStartCode = 'D1-01') {
  const trimmed = String(fullStartCode || '').trim() || 'D1-01';
  const numMatch = trimmed.match(/^(.*?)(\d+)$/);
  if (numMatch) {
    return {
      prefix: numMatch[1],
      startToken: numMatch[2],
      numberingMode: 'numeric'
    };
  }
  const alphaMatch = trimmed.match(/^(.*[-_])([A-Za-z])$/);
  if (alphaMatch) {
    return {
      prefix: alphaMatch[1],
      startToken: alphaMatch[2].toUpperCase(),
      numberingMode: 'alpha'
    };
  }
  return {
    prefix: `${trimmed.replace(/[-_]+$/, '')}-`,
    startToken: '01',
    numberingMode: 'numeric'
  };
}

/**
 * Creates a clean initial multi-condition Reaction Matrix state (optionally seeded from an existing experiment,
 * WITHOUT copying any measured weights/results and WITHOUT pre-filling demo QA numbers as defaults!).
 */
export function createReactionMatrixState({
  sourceExperiment = null,
  runCount = 4,
  startingCode = 'D1-01',
  seriesId = '',
  seriesName = ''
} = {}) {
  const count = Math.max(1, Math.min(MAX_MATRIX_RUNS, Number(runCount) || 4));
  const { prefix, startToken, numberingMode } = splitStartingRunCode(startingCode);
  const codes = generateMatrixRunCodes({
    prefix,
    startCodeOrNumber: startToken,
    count,
    numberingMode
  });

  const units = sourceExperiment?.units
    ? structuredClone(sourceExperiment.units)
    : { mass: 'mg', mole: 'mmol' };

  const sharedReagents = sourceExperiment?.stoichiometry?.length
    ? asArray(sourceExperiment.stoichiometry).map((row) => ({
        id: row.id || `mrow-${crypto.randomUUID()}`,
        type: row.type || 'reagent',
        name: row.name || '',
        formula: row.formula || '',
        mw: row.mw != null ? String(row.mw) : '',
        cas: row.cas || '',
        smiles: row.smiles || '',
        purity: '100',
        labelPurity:
          row.labelPurity ??
          (String(row.purity || '100').trim() !== '100' ? String(row.purity).trim() : ''),
        isLimiting: Boolean(row.isLimiting),
        stoichCoefficient: row.stoichCoefficient ?? '',
        plannedMass:
          row.isLimiting
            ? String(row.plannedMass || row.theoMass || '').trim()
            : '',
        plannedRatio:
          row.type === 'solvent' || row.type === 'base_acid'
            ? ''
            : row.isLimiting
            ? '1'
            : String(row.plannedRatio ?? row.molarRatioInput ?? (Number(row.eq) > 0 ? row.eq : '')).trim(),
        plannedVolume: row.type === 'solvent' ? String(row.plannedVolume || '').trim() : '',
        sourceSampleRef: row.sourceSampleRef ? structuredClone(row.sourceSampleRef) : null
      }))
    : [
        {
          id: `mrow-${crypto.randomUUID()}`,
          type: 'starting_material',
          name: '',
          formula: '',
          mw: '',
          cas: '',
          smiles: '',
          purity: '100',
          labelPurity: '',
          isLimiting: true,
          stoichCoefficient: '',
          plannedMass: '',
          plannedRatio: '1',
          plannedVolume: ''
        },
        {
          id: `mrow-${crypto.randomUUID()}`,
          type: 'reagent',
          name: '',
          formula: '',
          mw: '',
          cas: '',
          smiles: '',
          purity: '100',
          labelPurity: '',
          isLimiting: false,
          stoichCoefficient: '',
          plannedMass: '',
          plannedRatio: '',
          plannedVolume: ''
        },
        {
          id: `mrow-${crypto.randomUUID()}`,
          type: 'solvent',
          name: '',
          formula: '',
          mw: '',
          cas: '',
          smiles: '',
          purity: '100',
          labelPurity: '',
          isLimiting: false,
          stoichCoefficient: '',
          plannedMass: '',
          plannedRatio: '',
          plannedVolume: ''
        }
      ];

  const defaultTemp = sourceExperiment?.reactionTimer?.temperature || '';
  const defaultRpm = sourceExperiment?.reactionTimer?.stirringSpeed || '';
  const defaultWorkup = sourceExperiment?.workup?.extractionSolvent || '';

  const columns = codes.map((code) => ({
    colId: `mcol-${crypto.randomUUID()}`,
    code,
    customCodeEdited: false,
    // Per-column variable cells (empty string falls back to shared row default!)
    scaleMass: '', // Overrides limiting reagent plannedMass for this column
    scaleMoles: '', // Optional override in units.mole
    concentrationM: '', // Optional molarity M -> computes planned solvent volume
    temperature: defaultTemp,
    plannedHours: '',
    stirringSpeed: defaultRpm,
    workupNote: defaultWorkup,
    planNotes: '',
    // Keyed by sharedReagent.id so multiple reagents/catalysts/solvents stay strictly aligned even when reordered!
    eqByRowId: {},
    chemicalByRowId: {}, // { [rowId]: string | chemicalLibraryEntry }
    volumeByRowId: {}, // { [solventRowId]: '5' }
    manualCells: {} // { [cellKey]: true } tracks user-customized cells to warn before bulk overwrite
  }));

  return {
    title: sourceExperiment?.title || '',
    projectName: sourceExperiment?.projectName || '',
    projectId: sourceExperiment?.projectId || '',
    seriesId: seriesId || sourceExperiment?.seriesId || `SER-${crypto.randomUUID().slice(0, 8)}`,
    seriesName: seriesName || sourceExperiment?.seriesName || '',
    labRoom: sourceExperiment?.labRoom || 'Phòng Thí Nghiệm Hóa Dược',
    startingCode,
    numberingMode,
    units,
    sections: { ...DEFAULT_TEMPLATE_SECTIONS },
    targetMolecule: {
      name: sourceExperiment?.targetMolecule?.name || '',
      molecularFormula: sourceExperiment?.targetMolecule?.molecularFormula || '',
      molecularWeight:
        sourceExperiment?.targetMolecule?.molecularWeight &&
        sourceExperiment.targetMolecule.molecularWeight !== '0'
          ? String(sourceExperiment.targetMolecule.molecularWeight)
          : '',
      smiles: sourceExperiment?.targetMolecule?.smiles || '',
      stoichCoefficient: sourceExperiment?.targetMolecule?.stoichCoefficient ?? ''
    },
    sharedEquipment: asArray(sourceExperiment?.equipment),
    sharedWorkup: sourceExperiment?.workup ? structuredClone(sourceExperiment.workup) : {},
    sharedColumnParams: sourceExperiment?.columnAndYield?.columnParams
      ? structuredClone(sourceExperiment.columnAndYield.columnParams)
      : {},
    sharedCheckpoints: asArray(sourceExperiment?.checkpoints),
    sharedReagents,
    columns
  };
}

function getColumnCellValue(col, cellKey) {
  if (cellKey.startsWith('eq:')) return col.eqByRowId?.[cellKey.slice(3)] ?? '';
  if (cellKey.startsWith('chem:')) {
    const c = col.chemicalByRowId?.[cellKey.slice(5)];
    return typeof c === 'object' ? c?.name || '' : c ?? '';
  }
  if (cellKey.startsWith('vol:')) return col.volumeByRowId?.[cellKey.slice(4)] ?? '';
  return col[cellKey] ?? '';
}

export function setMatrixColumnCell(matrixState, colId, cellKey, value, { markManual = true } = {}) {
  return {
    ...matrixState,
    columns: asArray(matrixState.columns).map((col) => {
      if (col.colId !== colId) return col;
      const nextCol = {
        ...col,
        manualCells: markManual ? { ...(col.manualCells || {}), [cellKey]: true } : { ...(col.manualCells || {}) }
      };
      if (cellKey === 'code') {
        nextCol.code = String(value ?? '');
        nextCol.customCodeEdited = true;
      } else if (cellKey.startsWith('eq:')) {
        nextCol.eqByRowId = { ...(col.eqByRowId || {}), [cellKey.slice(3)]: String(value ?? '') };
      } else if (cellKey.startsWith('chem:')) {
        nextCol.chemicalByRowId = { ...(col.chemicalByRowId || {}), [cellKey.slice(5)]: value };
      } else if (cellKey.startsWith('vol:')) {
        nextCol.volumeByRowId = { ...(col.volumeByRowId || {}), [cellKey.slice(4)]: String(value ?? '') };
      } else {
        nextCol[cellKey] = String(value ?? '');
      }
      return nextCol;
    })
  };
}

/**
 * Checks whether applying `value` across `targetColIds` would overwrite any individually edited cells.
 */
export function detectMatrixOverwriteConflicts(matrixState, cellKey, targetColIds = [], newValue = '') {
  const targetSet = new Set(targetColIds);
  const strNew = typeof newValue === 'object' ? newValue?.name || '' : String(newValue ?? '');
  return asArray(matrixState.columns).filter((col) => {
    if (!targetSet.has(col.colId)) return false;
    if (!col.manualCells?.[cellKey]) return false;
    const cur = getColumnCellValue(col, cellKey);
    return String(cur).trim() !== '' && String(cur) !== strNew;
  });
}

export function applyMatrixValueToColumns(matrixState, cellKey, targetColIds = [], value = '') {
  const targetSet = new Set(targetColIds);
  let next = matrixState;
  for (const col of asArray(matrixState.columns)) {
    if (targetSet.has(col.colId)) {
      next = setMatrixColumnCell(next, col.colId, cellKey, value, { markManual: false });
    }
  }
  return next;
}

export function copyMatrixCellToRight(matrixState, fromColId, cellKey) {
  const cols = asArray(matrixState.columns);
  const startIdx = cols.findIndex((c) => c.colId === fromColId);
  if (startIdx < 0 || startIdx >= cols.length - 1) return matrixState;
  const sourceCol = cols[startIdx];
  const rawVal = cellKey.startsWith('chem:')
    ? sourceCol.chemicalByRowId?.[cellKey.slice(5)] ?? ''
    : getColumnCellValue(sourceCol, cellKey);
  const rightIds = cols.slice(startIdx + 1).map((c) => c.colId);
  return applyMatrixValueToColumns(matrixState, cellKey, rightIds, rawVal);
}

export function addOrDuplicateMatrixColumn(matrixState, { duplicateFromColId = null } = {}) {
  const cols = asArray(matrixState.columns);
  if (cols.length >= MAX_MATRIX_RUNS) {
    throw new Error(`Ma trận hỗ trợ tối đa ${MAX_MATRIX_RUNS} mẻ trong một lần tạo để đảm bảo tốc độ đồng bộ.`);
  }
  const { prefix, startToken, numberingMode } = splitStartingRunCode(matrixState.startingCode || cols[0]?.code || 'D1-01');
  const nextAutoCodes = generateMatrixRunCodes({
    prefix,
    startCodeOrNumber: startToken,
    count: cols.length + 1,
    numberingMode
  });
  const nextCode = nextAutoCodes[cols.length];

  const templateCol =
    (duplicateFromColId && cols.find((c) => c.colId === duplicateFromColId)) ||
    cols[cols.length - 1] ||
    {};

  const newCol = {
    ...structuredClone(templateCol),
    colId: `mcol-${crypto.randomUUID()}`,
    code: nextCode,
    customCodeEdited: false,
    manualCells: {}
  };

  return {
    ...matrixState,
    columns: [...cols, newCol]
  };
}

export function removeMatrixColumn(matrixState, colId) {
  const cols = asArray(matrixState.columns);
  if (cols.length <= 1) return matrixState;
  return {
    ...matrixState,
    columns: cols.filter((c) => c.colId !== colId)
  };
}

/**
 * Evaluates all columns of the Reaction Matrix:
 * - Resolves per-run stoichiometry rows (applying chemical replacements by `rowId`, Eq overrides, scale, and concentration).
 * - Computes planned masses (never touching `actualMass`!), total batch reagent summary, parameter differences,
 *   duplicate code warnings, and missing MW warnings.
 */
export function evaluateReactionMatrix(
  matrixState,
  {
    existingExperiments = [],
    applyConfirmedLabelPurity = false,
    confirmedPuritiesById = {},
    user = null,
    nowIso = new Date().toISOString()
  } = {}
) {
  const units = matrixState.units || { mass: 'mg', mole: 'mmol' };
  const sharedRows = asArray(matrixState.sharedReagents);
  const cols = asArray(matrixState.columns);
  const sec = { ...DEFAULT_TEMPLATE_SECTIONS, ...(matrixState.sections || {}) };

  const activeShared = sharedRows.filter((r) => !['solvent', 'base_acid', 'catalyst'].includes(r.type));
  const limitingShared = activeShared.find((r) => r.isLimiting) || activeShared[0] || null;

  const existingCodeSet = new Set(
    asArray(existingExperiments)
      .filter((e) => e && !e.inTrash)
      .map((e) => String(e.code || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const matrixCodeCounts = new Map();
  for (const col of cols) {
    const c = String(col.code || '').trim().toUpperCase();
    if (!c) continue;
    matrixCodeCounts.set(c, (matrixCodeCounts.get(c) || 0) + 1);
  }

  const duplicateCodes = [];
  const missingAlerts = [];

  const builtExperiments = cols.map((col, colIdx) => {
    const runCode = String(col.code || '').trim() || `RUN-${colIdx + 1}`;
    const upperCode = runCode.toUpperCase();
    if (existingCodeSet.has(upperCode) || (matrixCodeCounts.get(upperCode) || 0) > 1) {
      if (!duplicateCodes.includes(runCode)) duplicateCodes.push(runCode);
    }

    // Step 1: Resolve limiting planned moles for this column
    let limitingMol = 0;
    let resolvedLimitingRow = limitingShared;
    if (limitingShared && col.chemicalByRowId?.[limitingShared.id]) {
      resolvedLimitingRow = replaceReagentChemical(
        limitingShared,
        col.chemicalByRowId[limitingShared.id],
        { units, useConfirmedLabelPurity: applyConfirmedLabelPurity }
      );
    }

    if (resolvedLimitingRow) {
      const colScaleMoles = parseStrictDecimal(col.scaleMoles);
      const colScaleMass = parseStrictDecimal(col.scaleMass || resolvedLimitingRow.plannedMass);
      const limMw = parseStrictDecimal(resolvedLimitingRow.mw);
      const rawLimPurity =
        applyConfirmedLabelPurity && (confirmedPuritiesById[limitingShared.id] || resolvedLimitingRow.labelPurity)
          ? String(confirmedPuritiesById[limitingShared.id] || resolvedLimitingRow.labelPurity)
          : '100';
      const limPur = parseStrictDecimal(rawLimPurity);

      if (colScaleMoles.state === 'valid' && colScaleMoles.value > 0) {
        limitingMol = displayToMol(colScaleMoles.value, units.mole);
      } else if (
        colScaleMass.state === 'valid' &&
        colScaleMass.value > 0 &&
        limMw.state === 'valid' &&
        limMw.value > 0 &&
        limPur.state === 'valid' &&
        limPur.value > 0
      ) {
        const g = massToGrams(colScaleMass.value, units.mass);
        limitingMol = (g * (limPur.value / 100)) / limMw.value;
      } else if (colScaleMass.state === 'valid' && colScaleMass.value > 0 && limMw.state !== 'valid') {
        missingAlerts.push(`${runCode}: Chất giới hạn "${resolvedLimitingRow.name || 'SM'}" thiếu MW.`);
      }
    }

    // Step 2: Build independent stoichiometry rows for this run (preserving exact row order)
    const solventRowCount = sharedRows.filter((r) => r.type === 'solvent').length;
    const concParsed = parseStrictDecimal(col.concentrationM);
    const totalSolventMlFromConc =
      concParsed.state === 'valid' && concParsed.value > 0 && limitingMol > 0
        ? (limitingMol * 1000) / concParsed.value
        : null;

    const conditionParts = [];

    const runStoich = sharedRows.map((baseRow) => {
      const rowOverrideChem = col.chemicalByRowId?.[baseRow.id];
      const hasChemOverride =
        rowOverrideChem !== undefined &&
        (typeof rowOverrideChem === 'object'
          ? Boolean(String(rowOverrideChem?.name || '').trim())
          : String(rowOverrideChem).trim() !== '' && String(rowOverrideChem).trim() !== String(baseRow.name || '').trim());

      const rawLabelPur =
        confirmedPuritiesById[baseRow.id] ||
        (typeof rowOverrideChem === 'object' ? rowOverrideChem?.labelPurity : baseRow.labelPurity) ||
        '';
      const resolvedPurity =
        applyConfirmedLabelPurity && rawLabelPur && rawLabelPur !== '100'
          ? String(rawLabelPur)
          : '100';

      let workingRow = hasChemOverride
        ? replaceReagentChemical(baseRow, rowOverrideChem, {
            units,
            limitingPlannedMol: limitingMol,
            useConfirmedLabelPurity: applyConfirmedLabelPurity
          })
        : {
            ...structuredClone(baseRow),
            purity: resolvedPurity,
            actualMass: '',
            actualVolume: '',
            density: '',
            notes: '',
            moles: 0,
            eq: 0,
            molarRatio: 0
          };

      // Assign unique row ID for the generated experiment while remembering `matrixRowId` for preview alignment
      const matrixRowId = baseRow.id;
      workingRow.id = `reagent-${crypto.randomUUID()}`;
      workingRow.matrixRowId = matrixRowId;

      if (workingRow.type === 'solvent' || workingRow.type === 'base_acid') {
        const volOverride = col.volumeByRowId?.[matrixRowId];
        let plannedVol =
          volOverride !== undefined && String(volOverride).trim() !== ''
            ? String(volOverride).trim()
            : String(workingRow.plannedVolume || '').trim();
        if (!plannedVol && workingRow.type === 'solvent' && totalSolventMlFromConc != null && solventRowCount === 1) {
          plannedVol = String(Number(totalSolventMlFromConc.toFixed(6)));
        }
        workingRow.plannedVolume = plannedVol;
        workingRow.plannedMass = '';
        workingRow.theoMass = '';
        if (workingRow.name) conditionParts.push(workingRow.name);
        return workingRow;
      }

      const isLim = Boolean(limitingShared && matrixRowId === limitingShared.id);
      const eqStr = isLim
        ? '1'
        : col.eqByRowId?.[matrixRowId] !== undefined && String(col.eqByRowId[matrixRowId]).trim() !== ''
        ? String(col.eqByRowId[matrixRowId]).trim()
        : String(workingRow.plannedRatio || '').trim();

      workingRow.isLimiting = isLim;
      workingRow.plannedRatio = eqStr;

      if (isLim) {
        const explicitMass = String(col.scaleMass || baseRow.plannedMass || '').trim();
        if (explicitMass && !hasChemOverride) {
          workingRow.plannedMass = explicitMass;
          workingRow.theoMass = explicitMass;
        } else if (limitingMol > 0) {
          const calc = computePlannedReagentMass({
            limitingMol,
            plannedEq: '1',
            mw: workingRow.mw,
            purity: workingRow.purity,
            massUnit: units.mass
          });
          workingRow.plannedMass = calc.plannedMass;
          workingRow.theoMass = calc.plannedMass;
          if (calc.error) {
            workingRow.plannedError = calc.error;
            missingAlerts.push(`${runCode} · ${workingRow.name || 'SM'}: ${calc.error}`);
          }
        }
        if (limitingMol > 0) {
          workingRow.plannedMoles = String(molToDisplay(limitingMol, units.mole));
        }
      } else if (eqStr !== '') {
        if (limitingMol > 0) {
          const calc = computePlannedReagentMass({
            limitingMol,
            plannedEq: eqStr,
            mw: workingRow.mw,
            purity: workingRow.purity,
            massUnit: units.mass
          });
          workingRow.plannedMass = calc.plannedMass;
          workingRow.theoMass = calc.plannedMass;
          if (calc.error) {
            workingRow.plannedError = calc.error;
            missingAlerts.push(`${runCode} · ${workingRow.name || 'Chất'}: ${calc.error}`);
          }
        } else if (!workingRow.mw) {
          workingRow.plannedMass = '';
          workingRow.theoMass = '';
          workingRow.plannedError = 'Thiếu MW (> 0) để tính khối lượng dự kiến.';
          missingAlerts.push(`${runCode} · ${workingRow.name || 'Chất'}: Thiếu MW.`);
        }
        if (col.eqByRowId?.[matrixRowId]) {
          conditionParts.push(`${workingRow.name || 'Chất'} (${eqStr} Eq)`);
        }
      }

      if (hasChemOverride && workingRow.name) {
        conditionParts.push(workingRow.name);
      }

      // Enforce strict separation: measured fields ALWAYS stay blank!
      workingRow.actualMass = '';
      workingRow.actualVolume = '';
      workingRow.density = '';
      workingRow.notes = '';
      workingRow.moles = 0;
      workingRow.eq = 0;
      workingRow.molarRatio = 0;

      return workingRow;
    });

    if (col.temperature) conditionParts.push(`${col.temperature}${/°|C/i.test(col.temperature) ? '' : '°C'}`);
    if (col.plannedHours) conditionParts.push(`${col.plannedHours}h`);
    if (col.concentrationM) conditionParts.push(`${col.concentrationM} M`);

    const condSummary = [...new Set(conditionParts.filter(Boolean))].join(' · ');

    const exp = deriveExperiment({
      id: `EXP-${col.colId || crypto.randomUUID()}`,
      code: runCode,
      title: String(matrixState.title || 'Khảo sát điều kiện phản ứng').trim(),
      projectId: matrixState.projectId || '',
      projectName: String(matrixState.projectName || '').trim(),
      seriesId: matrixState.seriesId || `SER-${crypto.randomUUID().slice(0, 8)}`,
      seriesName: String(matrixState.seriesName || matrixState.title || 'Loạt khảo sát').trim(),
      conditionLabel: condSummary,
      plannedHours: String(col.plannedHours || '').trim(),
      plannedConcentrationM: String(col.concentrationM || '').trim(),
      planNotes: String(col.planNotes || '').trim(),
      pinned: false,
      archived: false,
      nextAction: String(col.planNotes || '').trim(),
      checkpoints: sec.conditions
        ? asArray(matrixState.sharedCheckpoints).map((chk) => ({
            id: `chk-${crypto.randomUUID()}`,
            kind: chk.kind || 'tlc',
            label: chk.label || 'Chấm TLC kiểm tra',
            mode: 'reaction',
            offsetSeconds: Number(chk.offsetSeconds) || 1800,
            targetElapsedSeconds: Number(chk.offsetSeconds) || 1800,
            dueAt: null,
            createdAt: nowIso,
            completedAt: null
          }))
        : [],
      quickNotes: [],
      samples: [],
      analytics: { records: [] },
      reportProducts: [],
      date: localDate(),
      researcher: user?.displayName || 'Nghiên cứu viên',
      labRoom: matrixState.labRoom || 'Phòng Thí Nghiệm Hóa Dược',
      creatorId: user?.uid || null,
      creatorEmail: user?.email || null,
      creatorName: user?.displayName || user?.email || 'Nghiên cứu viên',
      status: 'draft',
      inTrash: false,
      revision: 0,
      units: structuredClone(units),
      targetMolecule: sec.target
        ? {
            name: matrixState.targetMolecule?.name || 'Sản phẩm mục tiêu',
            molecularFormula: matrixState.targetMolecule?.molecularFormula || '',
            molecularWeight: matrixState.targetMolecule?.molecularWeight ?? '',
            smiles: matrixState.targetMolecule?.smiles || '',
            ...(matrixState.targetMolecule?.stoichCoefficient
              ? { stoichCoefficient: matrixState.targetMolecule.stoichCoefficient }
              : {}),
            appearance: ''
          }
        : { name: 'Sản phẩm mục tiêu', molecularFormula: '', molecularWeight: '', smiles: '', appearance: '' },
      equipment: sec.equipment
        ? asArray(matrixState.sharedEquipment).map((eq) => ({
            id: `eq-${crypto.randomUUID()}`,
            name: eq.name || 'Dụng cụ',
            quantity: Number(eq.quantity) || 1,
            checked: false,
            notes: eq.notes || ''
          }))
        : [],
      stoichiometry: runStoich,
      reactionTimer: {
        status: 'idle',
        totalSeconds: 0,
        lastStartTime: null,
        temperature: col.temperature
          ? /°|rt/i.test(col.temperature)
            ? col.temperature
            : `${col.temperature}°C`
          : 'Khuấy nhiệt độ phòng (RT)',
        stirringSpeed: col.stirringSpeed || '600 rpm',
        intervals: []
      },
      tlcTimeline: [],
      workup: {
        quenching: sec.workupAndColumn ? matrixState.sharedWorkup?.quenching || '' : '',
        extractionSolvent: col.workupNote || (sec.workupAndColumn ? matrixState.sharedWorkup?.extractionSolvent || '' : ''),
        washing: sec.workupAndColumn ? matrixState.sharedWorkup?.washing || '' : '',
        dryingAgent: sec.workupAndColumn ? matrixState.sharedWorkup?.dryingAgent || 'Na2SO4 khan' : 'Na2SO4 khan',
        rotavaporTemp: sec.workupAndColumn ? matrixState.sharedWorkup?.rotavaporTemp || '40°C' : '40°C',
        rotavaporPressure: sec.workupAndColumn ? matrixState.sharedWorkup?.rotavaporPressure || '' : '',
        residueAppearance: '',
        crudeTubes: [{ id: 'crude-tube-1', label: 'Ống 1', tareMass: '', grossMass: '', crudeMass: 0 }],
        crudeTareMass: '',
        crudeGrossMass: '',
        crudeMass: 0,
        crudeMassSource: 'tubes',
        workupNotes: ''
      },
      columnAndYield: {
        columnParams:
          sec.workupAndColumn && matrixState.sharedColumnParams
            ? structuredClone(matrixState.sharedColumnParams)
            : {
                silicaMass: '30',
                columnSize: '2.0 cm x 30 cm',
                eluentMode: 'gradient',
                isocraticSystem: 'Hexan : EtOAc',
                isocraticRatio: '4 : 1',
                gradientStart: 'Hexan : EtOAc (9 : 1)',
                gradientEnd: 'Hexan : EtOAc (4 : 1)',
                eluentGradient: 'Hexan : EtOAc (9 : 1) -> (4 : 1)'
              },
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
          targetMW: matrixState.targetMolecule?.molecularWeight ?? '',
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
      colId: col.colId,
      code: runCode,
      limitingMol,
      experiment: exp
    };
  });

  const prepSummary = aggregateBatchReagentPreparation(
    builtExperiments.map((b) => b.experiment),
    { displayMassUnit: units.mass }
  );

  return {
    runs: builtExperiments,
    experiments: builtExperiments.map((b) => b.experiment),
    duplicateCodes,
    missingAlerts,
    prepSummary
  };
}
