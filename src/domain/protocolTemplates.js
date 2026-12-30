import { asArray, deriveExperiment } from './experiment.js';
import { displayToMol, localDate, massToGrams, parseStrictDecimal, replaceReagentChemical } from './chemistry.js';

export const TEMPLATE_STORAGE_PREFIX = 'medchem_protocol_templates_v1';

export const DEFAULT_TEMPLATE_SECTIONS = Object.freeze({
  target: true,
  equipment: true,
  stoichiometry: true,
  conditions: true,
  workupAndColumn: true
});

export const TEMPLATE_SECTION_OPTIONS = Object.freeze([
  {
    key: 'target',
    label: 'Mục tiêu & Cấu trúc sản phẩm',
    description: 'Tên sản phẩm mục tiêu, CTHH, MW, SMILES, hệ số ν và hệ đơn vị (g/mol hoặc mg/mmol)'
  },
  {
    key: 'equipment',
    label: 'Danh mục dụng cụ chuẩn bị',
    description: 'Danh sách dụng cụ & số lượng (tự động đặt lại trạng thái chưa đánh dấu sẵn sàng)'
  },
  {
    key: 'stoichiometry',
    label: 'Hóa chất & Tỷ lệ mol dự kiến',
    description: 'Giữ tên chất, MW, tỷ lệ mol dự kiến; xóa trống m thực, V thực, d và ghi chú, độ sạch mặc định 100%'
  },
  {
    key: 'conditions',
    label: 'Điều kiện phản ứng & Khuôn mốc kiểm tra',
    description: 'Nhiệt độ, tốc độ khuấy từ và các mốc hẹn kiểm tra định kỳ (bỏ toàn bộ lịch sử giờ cũ)'
  },
  {
    key: 'workupAndColumn',
    label: 'Quy trình xử lý thô & Hệ dung môi cột',
    description: 'Tác nhân dập, dung môi chiết/rửa, làm khan, thông số cô quay và hệ rửa giải cột (xóa số cân cắn cũ)'
  }
]);

export const VARIABLE_AXES = Object.freeze([
  { id: 'solvent', label: 'Dung môi phản ứng', placeholder: 'VD: DCM, THF, DMF...' },
  { id: 'temperature', label: 'Nhiệt độ phản ứng', placeholder: 'VD: 0-5°C, RT (25°C), Hồi lưu 80°C...' },
  { id: 'catalyst', label: 'Xúc tác', placeholder: 'VD: Không xúc tác, DMAP, H2SO4 đặc...' },
  { id: 'custom', label: 'Biến khảo sát khác', placeholder: 'VD: Khuấy 2h, Khuấy 6h, Dưới khí N2...' }
]);

/**
 * Sanitizes a single stoichiometry row for a new template/duplicated run.
 * STRICT RULE (Design Decision #2):
 * - Keep chemical identity & planned recipe hints (`plannedMass`, `plannedVolume`, `plannedRatio`).
 * - `actualMass`, `actualVolume`, `density`, and `notes` MUST be empty `''`.
 * - `purity` defaults to `'100'` unless the user explicitly confirmed applying non-100 label purity.
 * - `moles`, `eq`, `molarRatio` start at `0` until real weights/volumes are measured.
 */
export function sanitizeReagentForNewRun(
  row,
  {
    applyConfirmedLabelPurity = false,
    confirmedPuritiesById = {},
    sourceMassUnit = 'g'
  } = {}
) {
  const isMediumOrSolvent = row?.type === 'base_acid' || row?.type === 'solvent';
  const rawSourcePurity = String(row?.labelPurity ?? row?.purity ?? '100').trim();
  const confirmedVal = confirmedPuritiesById?.[row?.id] ?? rawSourcePurity;
  const shouldApplyLabelPurity =
    Boolean(applyConfirmedLabelPurity) &&
    confirmedVal !== '' &&
    confirmedVal !== '100';

  const resolvedPurity = shouldApplyLabelPurity ? String(confirmedVal) : '100';

  const plannedRatio = isMediumOrSolvent
    ? ''
    : row?.isLimiting
    ? '1'
    : String(
        row?.plannedRatio ??
          row?.molarRatioInput ??
          (Number(row?.eq) > 0 ? row.eq : Number(row?.molarRatio) > 0 ? row.molarRatio : '')
      );

  const plannedMass = isMediumOrSolvent
    ? ''
    : String(row?.plannedMass || row?.theoMass || row?.actualMass || '').trim();

  const plannedVolume = String(row?.plannedVolume || row?.actualVolume || '').trim();

  const baseClean = {
    id: `reagent-${crypto.randomUUID()}`,
    type: row?.type || 'reagent',
    name: row?.name || '',
    formula: row?.formula || '',
    mw: row?.mw != null ? String(row.mw) : '',
    purity: resolvedPurity,
    ...(rawSourcePurity && rawSourcePurity !== '100' ? { labelPurity: rawSourcePurity } : {}),
    isLimiting: Boolean(row?.isLimiting),
    ...(row?.stoichCoefficient != null && row?.stoichCoefficient !== ''
      ? { stoichCoefficient: row.stoichCoefficient }
      : {}),
    isLiquid: Boolean(row?.isLiquid),
    // Planned reference hints (clearly separated from measured values!)
    plannedRatio,
    plannedMass,
    plannedVolume,
    plannedMassUnit: row?.plannedMassUnit || sourceMassUnit || 'g',
    theoMass: !isMediumOrSolvent && row?.theoMass ? String(row.theoMass) : '',
    // Strictly blank measured inputs
    actualMass: '',
    actualVolume: '',
    density: '',
    notes: '',
    moles: 0,
    eq: 0,
    molarRatio: 0
  };

  if (isMediumOrSolvent) {
    return {
      ...baseClean,
      isLimiting: false,
      concUnit: row?.concUnit || 'C%',
      ...(row?.concentration !== undefined ? { concentration: String(row.concentration) } : {}),
      ...(row?.concentrationPercent !== undefined
        ? { concentrationPercent: String(row.concentrationPercent) }
        : {}),
      ...(row?.concentrationBasis ? { concentrationBasis: row.concentrationBasis } : {}),
      ...(row?.nFactor ? { nFactor: String(row.nFactor) } : {})
    };
  }

  return baseClean;
}

/**
 * Extracts non-100% purity reagents from a source experiment/template so the UI can ask
 * for explicit user confirmation before applying label purities.
 */
export function findNonDefaultPurityReagents(sourceExperiment) {
  return asArray(sourceExperiment?.stoichiometry)
    .filter((r) => r.type !== 'solvent')
    .map((r) => {
      const candidate = String(r.labelPurity ?? r.purity ?? '100').trim();
      return { id: r.id, name: r.name || 'Hóa chất', labelPurity: candidate };
    })
    .filter((item) => item.labelPurity !== '' && item.labelPurity !== '100');
}

/**
 * Builds a concise human-readable preview of what a template run will carry over.
 */
export function buildTemplateConditionPreview(sourceExperiment, sections = DEFAULT_TEMPLATE_SECTIONS) {
  const sec = { ...DEFAULT_TEMPLATE_SECTIONS, ...(sections || {}) };
  const stoich = asArray(sourceExperiment?.stoichiometry);
  const reactants = stoich.filter((r) => r.type !== 'base_acid' && r.type !== 'solvent');
  const mediums = stoich.filter((r) => r.type === 'base_acid');
  const solvents = stoich.filter((r) => r.type === 'solvent');

  return {
    targetSummary: sec.target
      ? `${sourceExperiment?.targetMolecule?.name || 'Chưa đặt tên'}${
          sourceExperiment?.targetMolecule?.molecularWeight &&
          sourceExperiment.targetMolecule.molecularWeight !== '0'
            ? ` (MW ${sourceExperiment.targetMolecule.molecularWeight} g/mol)`
            : ''
        } · Hệ ${sourceExperiment?.units?.mass || 'g'}/${sourceExperiment?.units?.mole || 'mol'}`
      : 'Không sao chép (dùng mục tiêu mới)',
    equipmentCount: sec.equipment ? asArray(sourceExperiment?.equipment).length : 0,
    reactantsSummary: sec.stoichiometry
      ? reactants.map((r) => {
          const ratio = r.isLimiting
            ? '1.0 Eq (mốc)'
            : r.molarRatioInput || (Number(r.eq) > 0 ? `${Number(r.eq).toFixed(2)} Eq` : 'dự kiến');
          return `${r.name || 'Chất'} (${ratio})`;
        })
      : [],
    solventSummary: sec.stoichiometry
      ? [...solvents, ...mediums].map((s) => s.name).filter(Boolean)
      : [],
    conditionsSummary: sec.conditions
      ? [
          sourceExperiment?.reactionTimer?.temperature || 'Chưa ghi nhiệt độ',
          sourceExperiment?.reactionTimer?.stirringSpeed || ''
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Không sao chép điều kiện nhiệt/khuấy',
    workupColumnSummary: sec.workupAndColumn
      ? [
          sourceExperiment?.workup?.extractionSolvent || '',
          sourceExperiment?.columnAndYield?.columnParams?.eluentGradient
            ? `Cột: ${sourceExperiment.columnAndYield.columnParams.eluentGradient}`
            : ''
        ]
          .filter(Boolean)
          .join(' · ') || 'Mang theo thông số xử lý thô & cột mặc định'
      : 'Khởi tạo trắng phần xử lý thô & cột'
  };
}

function inferLimitingPlannedMol(stoichiometry = [], units = { mass: 'g', mole: 'mol' }) {
  const active = asArray(stoichiometry).filter((r) => !['solvent', 'base_acid', 'catalyst'].includes(r.type));
  const lim = active.find((r) => r.isLimiting) || active[0];
  if (!lim) return 0;
  if (lim.plannedMoles != null && String(lim.plannedMoles).trim() !== '') {
    const pm = parseStrictDecimal(lim.plannedMoles);
    if (pm.state === 'valid' && pm.value > 0) return displayToMol(pm.value, units.mole);
  }
  const massParsed = parseStrictDecimal(lim.plannedMass || lim.theoMass);
  const mwParsed = parseStrictDecimal(lim.mw);
  const purityParsed =
    lim.purity === '' || lim.purity == null ? { state: 'valid', value: 100 } : parseStrictDecimal(lim.purity);
  if (
    massParsed.state === 'valid' &&
    massParsed.value > 0 &&
    mwParsed.state === 'valid' &&
    mwParsed.value > 0 &&
    purityParsed.state === 'valid' &&
    purityParsed.value > 0
  ) {
    const grams = massToGrams(massParsed.value, lim.plannedMassUnit || units.mass);
    return (grams * (purityParsed.value / 100)) / mwParsed.value;
  }
  return 0;
}

export function applyVariantOverrideToRun(
  runDraft,
  axis,
  rawValue,
  { targetRowId = null, chemicalEntry = null, useConfirmedLabelPurity = false } = {}
) {
  const isChemObject = rawValue && typeof rawValue === 'object';
  const val = isChemObject ? String(rawValue.name || '').trim() : String(rawValue || '').trim();
  const chemPayload = chemicalEntry || (isChemObject ? rawValue : { name: val });
  if (!val) return runDraft;

  if (axis === 'temperature') {
    return {
      ...runDraft,
      conditionLabel: `Nhiệt độ: ${val}`,
      reactionTimer: {
        ...runDraft.reactionTimer,
        temperature: val
      }
    };
  }

  if (axis === 'solvent' || axis === 'catalyst' || axis === 'reagent') {
    const roleType = axis === 'solvent' ? 'solvent' : axis === 'catalyst' ? 'catalyst' : 'reagent';
    const labelPrefix = axis === 'solvent' ? 'Dung môi' : axis === 'catalyst' ? 'Xúc tác' : 'Tác chất';
    const stoich = asArray(runDraft.stoichiometry);
    const units = runDraft.units || { mass: 'g', mole: 'mol' };
    const limitingPlannedMol = inferLimitingPlannedMol(stoich, units);

    const targetIdx = targetRowId
      ? stoich.findIndex((r) => r.id === targetRowId)
      : stoich.findIndex((r) => r.type === roleType);

    let nextStoich;
    if (targetIdx >= 0) {
      nextStoich = stoich.map((r, idx) =>
        idx === targetIdx
          ? replaceReagentChemical(r, { ...chemPayload, type: r.type || roleType }, {
              units,
              limitingPlannedMol,
              useConfirmedLabelPurity
            })
          : r
      );
    } else {
      nextStoich = [
        ...stoich,
        replaceReagentChemical(
          { id: targetRowId || `reagent-${crypto.randomUUID()}`, type: roleType },
          { ...chemPayload, type: roleType },
          { units, limitingPlannedMol, useConfirmedLabelPurity }
        )
      ];
    }
    return {
      ...runDraft,
      conditionLabel: `${labelPrefix}: ${val}`,
      stoichiometry: nextStoich
    };
  }

  return {
    ...runDraft,
    conditionLabel: val
  };
}

/**
 * Generates 1 run (standard template clone) or multiple runs (A/B/C condition screening series)
 * from a source experiment or saved versioned protocol template.
 */
export function buildExperimentsFromTemplate({
  source,
  templateMeta = null, // { templateId, familyId, name, version }
  sections = DEFAULT_TEMPLATE_SECTIONS,
  baseCode = 'SYN-NEW',
  baseTitle = 'Thí nghiệm mới',
  projectName = '',
  seriesId = '',
  seriesName = '',
  conditionLabel = '',
  variantMode = false,
  variantAxis = 'solvent',
  variants = [], // [{ suffix: 'A', value: 'DCM' }, { suffix: 'B', value: 'THF' }]
  applyConfirmedLabelPurity = false,
  confirmedPuritiesById = {},
  user = null,
  nowIso = new Date().toISOString()
} = {}) {
  const sec = { ...DEFAULT_TEMPLATE_SECTIONS, ...(sections || {}) };
  const src = source || {};
  const units = sec.target && src.units ? { ...src.units } : { mass: 'g', mole: 'mol' };

  const cleanEquipment = sec.equipment
    ? asArray(src.equipment).map((eq) => ({
        id: `eq-${crypto.randomUUID()}`,
        name: eq.name || 'Dụng cụ',
        quantity: Number(eq.quantity) || 1,
        checked: false,
        notes: eq.notes || ''
      }))
    : [];

  const cleanStoichiometry = sec.stoichiometry
    ? asArray(src.stoichiometry).map((row) =>
        sanitizeReagentForNewRun(row, {
          applyConfirmedLabelPurity,
          confirmedPuritiesById,
          sourceMassUnit: src.units?.mass || 'g'
        })
      )
    : [];

  // Carry over recurring checkpoint templates (resetting completedAt and dueAt until timer starts)
  const templateCheckpoints = sec.conditions
    ? asArray(src.checkpoints).map((chk) => {
        const offsetSecs = Number(chk.offsetSeconds) || 1800;
        return {
          id: `chk-${crypto.randomUUID()}`,
          kind: chk.kind || 'tlc',
          label: chk.label || 'Chấm TLC kiểm tra',
          mode: 'reaction',
          offsetSeconds: offsetSecs,
          targetElapsedSeconds: offsetSecs,
          dueAt: null,
          createdAt: nowIso,
          completedAt: null
        };
      })
    : [];

  const cleanTarget = sec.target
    ? {
        name: src.targetMolecule?.name || 'Sản phẩm mục tiêu',
        molecularFormula: src.targetMolecule?.molecularFormula || '',
        molecularWeight: src.targetMolecule?.molecularWeight ?? '0',
        smiles: src.targetMolecule?.smiles || '',
        ...(src.targetMolecule?.molblock ? { molblock: src.targetMolecule.molblock } : {}),
        ...(src.targetMolecule?.structureSvg ? { structureSvg: src.targetMolecule.structureSvg } : {}),
        ...(src.targetMolecule?.stoichCoefficient
          ? { stoichCoefficient: src.targetMolecule.stoichCoefficient }
          : {}),
        appearance: ''
      }
    : {
        name: 'Sản phẩm mục tiêu',
        molecularFormula: '',
        molecularWeight: '0',
        smiles: '',
        appearance: ''
      };

  const cleanWorkup = sec.workupAndColumn
    ? {
        quenching: src.workup?.quenching || '',
        extractionSolvent: src.workup?.extractionSolvent || '',
        washing: src.workup?.washing || '',
        dryingAgent: src.workup?.dryingAgent || 'Na2SO4 khan',
        rotavaporTemp: src.workup?.rotavaporTemp || '40°C',
        rotavaporPressure: src.workup?.rotavaporPressure || '',
        residueAppearance: '',
        crudeTubes: [{ id: 'crude-tube-1', label: 'Ống 1', tareMass: '', grossMass: '', crudeMass: 0 }],
        crudeTareMass: '',
        crudeGrossMass: '',
        crudeMass: 0,
        crudeMassSource: 'tubes',
        workupNotes: ''
      }
    : {
        quenching: '',
        extractionSolvent: '',
        washing: '',
        dryingAgent: 'Na2SO4 khan',
        rotavaporTemp: '40°C',
        rotavaporPressure: '',
        residueAppearance: '',
        crudeTubes: [{ id: 'crude-tube-1', label: 'Ống 1', tareMass: '', grossMass: '', crudeMass: 0 }],
        crudeTareMass: '',
        crudeGrossMass: '',
        crudeMass: 0,
        crudeMassSource: 'tubes',
        workupNotes: ''
      };

  const defaultColumnParams = {
    silicaMass: '30',
    columnSize: '2.0 cm x 30 cm',
    eluentMode: 'gradient',
    isocraticSystem: 'Hexan : EtOAc',
    isocraticRatio: '4 : 1',
    gradientStart: 'Hexan : EtOAc (9 : 1)',
    gradientEnd: 'Hexan : EtOAc (4 : 1)',
    eluentGradient: 'Hexan : EtOAc (9 : 1) -> (4 : 1)'
  };

  const cleanColumnAndYield = {
    columnParams:
      sec.workupAndColumn && src.columnAndYield?.columnParams
        ? { ...defaultColumnParams, ...src.columnAndYield.columnParams }
        : defaultColumnParams,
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
      targetMW: cleanTarget.molecularWeight && cleanTarget.molecularWeight !== '0' ? String(cleanTarget.molecularWeight) : '',
      theoreticalYield: 0,
      yieldPercent: 0,
      purityHplc: '',
      hplcConfirmed: false,
      assayMassPercent: '',
      meltingPoint: '',
      productAppearance: '',
      fractionTlcImages: []
    }
  };

  const activeVariants =
    variantMode && Array.isArray(variants) && variants.filter((v) => String(v?.value || '').trim()).length > 0
      ? variants.filter((v) => String(v?.value || '').trim())
      : null;

  const effectiveProject = String(projectName ?? src.projectName ?? '').trim();
  const effectiveSeriesName = String(
    seriesName || (activeVariants ? baseTitle : src.seriesName || '')
  ).trim();
  const effectiveSeriesId =
    effectiveSeriesName || seriesId || activeVariants
      ? seriesId || src.seriesId || `SER-${crypto.randomUUID().slice(0, 8)}`
      : '';

  const resolvedTemplateSource = templateMeta
    ? {
        templateId: templateMeta.id || templateMeta.templateId,
        familyId: templateMeta.familyId,
        name: templateMeta.name,
        version: templateMeta.version
      }
    : src.id
    ? {
        sourceExperimentId: src.id,
        sourceCode: src.code || '',
        version: src.templateSource?.version || 1
      }
    : null;

  const buildSingle = ({ code, title, condLabel }) => {
    const expId = `EXP-${crypto.randomUUID()}`;
    return {
      id: expId,
      code,
      title,
      projectName: effectiveProject,
      ...(effectiveSeriesId ? { seriesId: effectiveSeriesId, seriesName: effectiveSeriesName || baseTitle } : {}),
      ...(condLabel ? { conditionLabel: condLabel } : {}),
      ...(resolvedTemplateSource ? { templateSource: resolvedTemplateSource } : {}),
      pinned: false,
      nextAction: '',
      checkpoints: structuredClone(templateCheckpoints),
      date: localDate(),
      researcher: user?.displayName || src.researcher || 'Nghiên cứu viên',
      labRoom: src.labRoom || 'Phòng Thí Nghiệm Hóa Dược',
      creatorId: user?.uid || null,
      creatorEmail: user?.email || null,
      creatorName: user?.displayName || user?.email || 'Nghiên cứu viên',
      status: 'draft',
      inTrash: false,
      trashedAt: null,
      revision: 0,
      auditTrail: [],
      units: structuredClone(units),
      targetMolecule: structuredClone(cleanTarget),
      equipment: cleanEquipment.map((eq) => ({ ...eq, id: `eq-${crypto.randomUUID()}` })),
      stoichiometry: cleanStoichiometry.map((r) => ({ ...r, id: `reagent-${crypto.randomUUID()}` })),
      reactionTimer: {
        status: 'idle',
        totalSeconds: 0,
        lastStartTime: null,
        temperature: sec.conditions ? src.reactionTimer?.temperature || 'Khuấy nhiệt độ phòng (RT)' : 'Khuấy nhiệt độ phòng (RT)',
        stirringSpeed: sec.conditions ? src.reactionTimer?.stirringSpeed || '600 rpm' : '600 rpm',
        intervals: []
      },
      tlcTimeline: [],
      samples: [],
      analytics: { records: [] },
      reportProducts: [],
      workup: structuredClone(cleanWorkup),
      columnAndYield: structuredClone(cleanColumnAndYield),
      createdAt: nowIso,
      updatedAt: nowIso
    };
  };

  if (!activeVariants) {
    return [
      deriveExperiment(
        buildSingle({
          code: String(baseCode || 'SYN-NEW').trim(),
          title: String(baseTitle || 'Thí nghiệm mới').trim(),
          condLabel: String(conditionLabel || '').trim()
        })
      )
    ];
  }

  return activeVariants.map((variant, idx) => {
    const suffix = String(variant.suffix || String.fromCharCode(65 + idx)).trim();
    const cleanBase = String(baseCode || 'SYN').trim().replace(/[-_]+$/, '');
    const runCode = `${cleanBase}-${suffix}`;
    const rawRun = buildSingle({
      code: runCode,
      title: `${String(baseTitle || 'Thí nghiệm').trim()} (${suffix}: ${String(variant.value).trim()})`,
      condLabel: ''
    });
    const customized = applyVariantOverrideToRun(rawRun, variantAxis, variant.value, {
      targetRowId: variant.targetRowId || null,
      chemicalEntry: variant.chemicalEntry || null,
      useConfirmedLabelPurity: applyConfirmedLabelPurity
    });
    return deriveExperiment(customized);
  });
}

// ============================================================================
// VERSIONED PROTOCOL TEMPLATE REPOSITORY (Scoped per user account)
// ============================================================================

function getTemplateStorageKey(uid) {
  return `${TEMPLATE_STORAGE_PREFIX}:${String(uid || 'anonymous').trim()}`;
}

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

export function readProtocolTemplates(uid, explicitStorage) {
  if (!uid) return [];
  const storage = resolveStorage(explicitStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(getTemplateStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t) => t && t.id && t.snapshot) : [];
  } catch {
    return [];
  }
}

export function writeProtocolTemplates(uid, templates, explicitStorage) {
  if (!uid) return [];
  const storage = resolveStorage(explicitStorage);
  const safeList = Array.isArray(templates) ? templates : [];
  if (storage) {
    try {
      storage.setItem(getTemplateStorageKey(uid), JSON.stringify(safeList));
    } catch {
      // Ignore storage quota errors
    }
  }
  return safeList;
}

/**
 * Saves an experiment as a clean, immutable versioned protocol template (`v1`, `v2`, ...).
 * Passing an existing `familyId` creates a new version (`latestVersion + 1`) without mutating earlier versions.
 */
export function createVersionedProtocolTemplate({
  experiment,
  existingTemplates = [],
  name,
  familyId = null,
  changeNote = '',
  nowIso = new Date().toISOString()
} = {}) {
  if (!experiment) throw new Error('Cần chọn phản ứng nguồn để lưu mẫu quy trình.');
  const trimmedName = String(name || experiment.title || 'Mẫu quy trình tổng hợp').trim();
  const resolvedFamilyId =
    familyId ||
    existingTemplates.find((t) => t.name.toLowerCase() === trimmedName.toLowerCase())?.familyId ||
    `TPLFAM-${crypto.randomUUID().slice(0, 8)}`;

  const familyVersions = existingTemplates.filter((t) => t.familyId === resolvedFamilyId);
  const nextVersion =
    familyVersions.length > 0
      ? Math.max(...familyVersions.map((t) => Number(t.version) || 1)) + 1
      : 1;

  // Store a sanitized snapshot (zero measured weights or TLC photos, preserving planned ratios & labelPurity metadata)
  const cleanSnapshot = {
    code: experiment.code || '',
    title: trimmedName,
    projectName: experiment.projectName || '',
    labRoom: experiment.labRoom || '',
    units: structuredClone(experiment.units || { mass: 'g', mole: 'mol' }),
    targetMolecule: {
      name: experiment.targetMolecule?.name || '',
      molecularFormula: experiment.targetMolecule?.molecularFormula || '',
      molecularWeight: experiment.targetMolecule?.molecularWeight ?? '0',
      smiles: experiment.targetMolecule?.smiles || '',
      ...(experiment.targetMolecule?.stoichCoefficient
        ? { stoichCoefficient: experiment.targetMolecule.stoichCoefficient }
        : {})
    },
    equipment: asArray(experiment.equipment).map((eq) => ({
      id: eq.id,
      name: eq.name,
      quantity: eq.quantity,
      checked: false,
      notes: eq.notes || ''
    })),
    stoichiometry: asArray(experiment.stoichiometry).map((row) => ({
      ...sanitizeReagentForNewRun(row, {
        applyConfirmedLabelPurity: false,
        sourceMassUnit: experiment.units?.mass || 'g'
      }),
      // Keep original non-100 purity only in `labelPurity` so future runs prompt confirmation
      labelPurity:
        row.labelPurity ??
        (String(row.purity || '100').trim() !== '100' ? String(row.purity).trim() : undefined)
    })),
    reactionTimer: {
      temperature: experiment.reactionTimer?.temperature || '',
      stirringSpeed: experiment.reactionTimer?.stirringSpeed || ''
    },
    checkpoints: asArray(experiment.checkpoints).map((chk) => ({
      kind: chk.kind || 'tlc',
      label: chk.label || 'Chấm TLC kiểm tra',
      offsetSeconds: Number(chk.offsetSeconds) || 1800
    })),
    workup: {
      quenching: experiment.workup?.quenching || '',
      extractionSolvent: experiment.workup?.extractionSolvent || '',
      washing: experiment.workup?.washing || '',
      dryingAgent: experiment.workup?.dryingAgent || 'Na2SO4 khan',
      rotavaporTemp: experiment.workup?.rotavaporTemp || '40°C',
      rotavaporPressure: experiment.workup?.rotavaporPressure || ''
    },
    columnAndYield: {
      columnParams: structuredClone(experiment.columnAndYield?.columnParams || {})
    }
  };

  const newTemplate = {
    id: `TPL-${crypto.randomUUID()}`,
    familyId: resolvedFamilyId,
    name: trimmedName,
    version: nextVersion,
    changeNote: String(changeNote || '').trim(),
    sourceCode: experiment.code || '',
    createdAt: nowIso,
    snapshot: cleanSnapshot
  };

  return {
    template: newTemplate,
    templates: [newTemplate, ...existingTemplates]
  };
}
