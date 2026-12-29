import { asArray, timerTotal } from './experiment.js';
import { decimal } from './chemistry.js';
import { formatDecimal } from './display.js';

/**
 * Normalizes an eluent string so chemically identical solvent notations match
 * (e.g. "Hexan : EtOAc (3 : 1)" and "hexan:etoac (3:1)") while rejecting empty/unknown eluents.
 */
export function normalizeEluentKey(eluent) {
  const raw = String(eluent || '').trim();
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[–—]/g, '-');
}

function hasMeasuredTubeWeights(tubes = []) {
  return asArray(tubes).some((t) => {
    const tare = decimal(t?.tareMass, 0);
    const gross = decimal(t?.grossMass, 0);
    return gross > 0 && tare >= 0 && gross > tare;
  });
}

function extractMeasuredCrudeMass(exp) {
  const workup = exp?.workup || {};
  const crudeVal = Number(workup.crudeMass);
  if (workup.crudeMassSource === 'manual') {
    const rawStr = String(workup.crudeMass ?? '').trim();
    return rawStr !== '' && rawStr !== '0' && Number.isFinite(crudeVal) && crudeVal > 0
      ? crudeVal
      : null;
  }
  if (hasMeasuredTubeWeights(workup.crudeTubes) && Number.isFinite(crudeVal) && crudeVal > 0) {
    return crudeVal;
  }
  return null;
}

function extractMeasuredIsolatedProduct(exp) {
  const yieldData = exp?.columnAndYield?.eppendorfYield || {};
  const spcTubes = asArray(yieldData.tubes).filter((t) => (t.tag || 'spc') === 'spc');
  const measured = hasMeasuredTubeWeights(spcTubes);
  const prodMass = Number(yieldData.productMass);
  if (!measured || !Number.isFinite(prodMass) || prodMass <= 0) {
    return { productMass: null, isolatedYieldPercent: null };
  }
  const yieldPct = Number(yieldData.yieldPercent);
  return {
    productMass: prodMass,
    isolatedYieldPercent: Number.isFinite(yieldPct) && yieldPct > 0 ? yieldPct : null
  };
}

function extractMeasuredHplcAreaPercent(exp) {
  const raw = String(exp?.columnAndYield?.eppendorfYield?.purityHplc ?? '').trim();
  if (raw !== '') {
    const parsed = decimal(raw, NaN);
    // Legacy blank records initialized purityHplc to '0' before any product/HPLC existed.
    // Treat '0' with zero product mass and no HPLC analytics record as unmeasured.
    const hasHplcRecord = asArray(exp?.analytics?.records).some(
      (r) => String(r.kind || '').toUpperCase() === 'HPLC'
    );
    const hasProduct = Number(exp?.columnAndYield?.eppendorfYield?.productMass) > 0;
    if (Number.isFinite(parsed) && (parsed > 0 || hasHplcRecord || (raw === '0' && hasProduct && hasHplcRecord))) {
      return parsed;
    }
  }

  // Fallback: check linked HPLC analytical record if numeric found% was entered
  const hplcRec = asArray(exp?.analytics?.records).find(
    (r) => String(r.kind || '').toUpperCase() === 'HPLC' && String(r.found || '').trim() !== ''
  );
  if (hplcRec) {
    const numMatch = String(hplcRec.found).match(/\d+(?:[.,]\d+)?/);
    if (numMatch) {
      const val = decimal(numMatch[0], NaN);
      if (Number.isFinite(val)) return val;
    }
  }
  return null;
}

function extractMeasuredAssay(exp) {
  const yieldData = exp?.columnAndYield?.eppendorfYield || {};
  const rawAssay = String(yieldData.assayMassPercent ?? '').trim();
  if (!rawAssay) {
    return { assayMassPercent: null, assayYieldPercent: null };
  }
  const val = decimal(rawAssay, NaN);
  if (!Number.isFinite(val) || val < 0 || val > 100) {
    return { assayMassPercent: null, assayYieldPercent: null };
  }
  const isolated = extractMeasuredIsolatedProduct(exp);
  const assayYield =
    isolated.isolatedYieldPercent != null
      ? (isolated.isolatedYieldPercent * val) / 100
      : null;
  return {
    assayMassPercent: val,
    assayYieldPercent: assayYield
  };
}

/**
 * Extracts all valid Rf measurements for an experiment grouped by known eluent system,
 * plus any uncomparable Rf entries missing an eluent declaration.
 */
export function extractComparableRfByEluent(exp) {
  const byEluent = new Map();
  const missingEluentSpots = [];

  const registerSpot = (rawRf, rawEluent, sourceLabel) => {
    const rfStr = String(rawRf ?? '').trim();
    if (!rfStr) return;
    const rfNum = decimal(rfStr, NaN);
    if (!Number.isFinite(rfNum) || rfNum < 0 || rfNum > 1) return;

    const eluentClean = String(rawEluent || '').trim();
    const key = normalizeEluentKey(eluentClean);
    if (!key) {
      missingEluentSpots.push({ rf: rfNum, sourceLabel });
      return;
    }
    if (!byEluent.has(key)) {
      byEluent.set(key, {
        eluentKey: key,
        eluentLabel: eluentClean,
        entries: []
      });
    }
    byEluent.get(key).entries.push({ rf: rfNum, sourceLabel });
  };

  // 1. Post-column purity plates (highest specificity for isolated product Rf)
  for (const prod of asArray(exp?.reportProducts)) {
    for (const [idx, plate] of asArray(prod.plates).entries()) {
      registerSpot(plate.rf, plate.eluent, `${prod.name || 'SP'} · Bản sau cột #${idx + 1}`);
    }
  }

  // 2. Reaction TLC timeline plates (prioritize product spot or latest plate spots)
  const timeline = asArray(exp?.tlcTimeline);
  if (timeline.length > 0) {
    const latestPlate = timeline[timeline.length - 1];
    for (const spot of asArray(latestPlate.spots)) {
      registerSpot(spot.rf, latestPlate.eluent, `${spot.label || 'Vết'} (${latestPlate.minute ?? 0}p)`);
    }
  }

  // 3. Sample-attached TLC Rf if present
  for (const sample of asArray(exp?.samples)) {
    if (sample.attachedTlc?.rf != null && String(sample.attachedTlc.rf).trim() !== '') {
      registerSpot(sample.attachedTlc.rf, sample.attachedTlc.eluent, `Mẫu ${sample.sampleCode}`);
    }
  }

  return { byEluent, missingEluentSpots };
}

/**
 * Builds a structured side-by-side comparison model for selected runs (e.g. A / B / C).
 * Enforces strict medicinal chemistry data rules:
 *  - Isolated yield (%), HPLC (area%), and Assay (% w/w) are strictly separate rows.
 *  - Unmeasured values are `null` (rendered blank / '—' in UI and `""` in CSV, NEVER fake `0`).
 *  - Rf values are ONLY placed on the same comparison row when they share a known eluent system.
 */
export function buildRunComparisonMatrix(experiments = []) {
  const runs = asArray(experiments);

  // Gather union of all known eluent systems across the selected runs
  const eluentCatalog = new Map();
  const rfMapsPerRun = new Map();

  for (const exp of runs) {
    const rfData = extractComparableRfByEluent(exp);
    rfMapsPerRun.set(exp.id, rfData);
    for (const [key, group] of rfData.byEluent.entries()) {
      if (!eluentCatalog.has(key)) {
        eluentCatalog.set(key, group.eluentLabel);
      }
    }
  }

  const columns = runs.map((exp) => {
    const stoich = asArray(exp.stoichiometry);
    const activeReagents = stoich.filter((r) => r.type !== 'base_acid' && r.type !== 'solvent');
    const limiting = activeReagents.find((r) => r.isLimiting) || activeReagents[0] || null;
    const solvents = stoich.filter((r) => r.type === 'solvent').map((s) => s.name).filter(Boolean);
    const catalysts = stoich.filter((r) => r.type === 'catalyst').map((c) => c.name).filter(Boolean);

    const moleUnit = exp.units?.mole || 'mol';
    const massUnit = exp.units?.mass || 'g';
    const limMoles = Number(limiting?.moles);
    const scaleMmol =
      Number.isFinite(limMoles) && limMoles > 0
        ? moleUnit === 'mmol'
          ? limMoles
          : limMoles * 1000
        : null;

    const totalSecs = timerTotal(exp.reactionTimer);
    const hoursStirred = totalSecs > 0 ? totalSecs / 3600 : null;

    const crudeMass = extractMeasuredCrudeMass(exp);
    const { productMass, isolatedYieldPercent } = extractMeasuredIsolatedProduct(exp);
    const hplcAreaPercent = extractMeasuredHplcAreaPercent(exp);
    const { assayMassPercent, assayYieldPercent } = extractMeasuredAssay(exp);

    const meltingPoint = String(exp.columnAndYield?.eppendorfYield?.meltingPoint || '').trim() || null;
    const analyticsSummary = asArray(exp.analytics?.records)
      .map((r) => `${r.kind}${r.sampleId ? ` (${r.sampleId})` : ''}: ${r.found || r.method || ''}`.trim())
      .filter(Boolean)
      .join('; ') || null;

    const notesSummary = [
      String(exp.conditionLabel || '').trim(),
      ...asArray(exp.quickNotes).map((q) => q.text),
      String(exp.workup?.workupNotes || '').trim()
    ]
      .filter(Boolean)
      .join(' | ') || null;

    const rfData = rfMapsPerRun.get(exp.id);
    const rfByEluent = {};
    for (const [elKey] of eluentCatalog.entries()) {
      const grp = rfData?.byEluent.get(elKey);
      rfByEluent[elKey] = grp
        ? grp.entries.map((e) => `${e.sourceLabel}: Rf ${formatDecimal(e.rf)}`).join('; ')
        : null;
    }

    const uncomparableRfWarning =
      rfData?.missingEluentSpots?.length > 0
        ? `Chưa ghi hệ dung môi (${rfData.missingEluentSpots.length} vết) — không so sánh Rf`
        : null;

    return {
      id: exp.id,
      code: exp.code || '',
      title: exp.title || '',
      date: exp.date || '',
      seriesName: exp.seriesName || '',
      projectName: exp.projectName || '',
      conditionLabel: String(exp.conditionLabel || '').trim() || null,
      limitingName: limiting?.name || null,
      scaleMmol,
      solventText: solvents.length > 0 ? solvents.join(', ') : null,
      catalystText: catalysts.length > 0 ? catalysts.join(', ') : null,
      temperature: String(exp.reactionTimer?.temperature || '').trim() || null,
      stirringSpeed: String(exp.reactionTimer?.stirringSpeed || '').trim() || null,
      hoursStirred,
      massUnit,
      crudeMass,
      productMass,
      isolatedYieldPercent,
      hplcAreaPercent,
      assayMassPercent,
      assayYieldPercent,
      meltingPoint,
      columnEluent: String(exp.columnAndYield?.columnParams?.eluentGradient || '').trim() || null,
      rfByEluent,
      uncomparableRfWarning,
      analyticsSummary,
      sampleCodes: asArray(exp.samples).map((s) => s.sampleCode).filter(Boolean).join(', ') || null,
      notesSummary
    };
  });

  const rfRows = [...eluentCatalog.entries()].map(([eluentKey, eluentLabel]) => ({
    key: `rf:${eluentKey}`,
    label: `Rf TLC (Hệ: ${eluentLabel})`,
    eluentKey,
    eluentLabel,
    getValue: (col) => col.rfByEluent[eluentKey] ?? null
  }));

  const rows = [
    { key: 'date', label: 'Ngày thực hiện', getValue: (c) => c.date || null },
    { key: 'conditionLabel', label: 'Biến khảo sát / Điều kiện riêng', getValue: (c) => c.conditionLabel },
    { key: 'limitingName', label: 'Chất giới hạn', getValue: (c) => c.limitingName },
    {
      key: 'scaleMmol',
      label: 'Quy mô nạp (mmol)',
      numeric: true,
      getValue: (c) => (c.scaleMmol != null ? formatDecimal(c.scaleMmol) : null)
    },
    { key: 'solvent', label: 'Dung môi phản ứng', getValue: (c) => c.solventText },
    { key: 'catalyst', label: 'Xúc tác', getValue: (c) => c.catalystText },
    { key: 'temperature', label: 'Nhiệt độ phản ứng', getValue: (c) => c.temperature },
    {
      key: 'hoursStirred',
      label: 'Thời gian khuấy (giờ)',
      numeric: true,
      getValue: (c) => (c.hoursStirred != null ? formatDecimal(c.hoursStirred) : null)
    },
    {
      key: 'crudeMass',
      label: 'Khối lượng cắn thô',
      numeric: true,
      getValue: (c) => (c.crudeMass != null ? `${formatDecimal(c.crudeMass)} ${c.massUnit}` : null)
    },
    {
      key: 'productMass',
      label: 'Khối lượng sản phẩm SPC',
      numeric: true,
      getValue: (c) => (c.productMass != null ? `${formatDecimal(c.productMass)} ${c.massUnit}` : null)
    },
    {
      key: 'isolatedYieldPercent',
      label: 'Hiệu suất phân lập SPC (%)',
      numeric: true,
      highlight: 'yield',
      getValue: (c) => (c.isolatedYieldPercent != null ? formatDecimal(c.isolatedYieldPercent) : null)
    },
    {
      key: 'hplcAreaPercent',
      label: 'Độ tinh khiết HPLC (area%)',
      numeric: true,
      highlight: 'hplc',
      getValue: (c) => (c.hplcAreaPercent != null ? formatDecimal(c.hplcAreaPercent) : null)
    },
    {
      key: 'assayMassPercent',
      label: 'Assay theo khối lượng (% w/w)',
      numeric: true,
      highlight: 'assay',
      getValue: (c) => (c.assayMassPercent != null ? formatDecimal(c.assayMassPercent) : null)
    },
    {
      key: 'assayYieldPercent',
      label: 'Hiệu suất hiệu chỉnh Assay (%)',
      numeric: true,
      getValue: (c) => (c.assayYieldPercent != null ? formatDecimal(c.assayYieldPercent) : null)
    },
    { key: 'meltingPoint', label: 'Điểm nóng chảy (Tnc)', getValue: (c) => c.meltingPoint },
    { key: 'columnEluent', label: 'Hệ dung môi cột sắc ký', getValue: (c) => c.columnEluent },
    ...rfRows,
    ...(columns.some((c) => c.uncomparableRfWarning)
      ? [
          {
            key: 'rfWarning',
            label: 'Cảnh báo Rf thiếu hệ dung môi',
            getValue: (c) => c.uncomparableRfWarning
          }
        ]
      : []),
    { key: 'sampleCodes', label: 'Mã mẫu lưu trữ / QR', getValue: (c) => c.sampleCodes },
    { key: 'analyticsSummary', label: 'Kết quả phân tích (HPLC/NMR/MS)', getValue: (c) => c.analyticsSummary },
    { key: 'notesSummary', label: 'Ghi chú & Quan sát', getValue: (c) => c.notesSummary }
  ];

  return { columns, rows, eluentSystems: [...eluentCatalog.values()] };
}

function escapeCsvCell(value) {
  if (value === null || value === undefined || value === '') return '';
  let str = String(value);
  // Prevent spreadsheet formula injection while keeping normal numbers intact
  if (/^[=+\-@]/.test(str) && !/^[+-]?\d+(?:[.,]\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports the side-by-side Run Comparison Matrix as a UTF-8 BOM CSV string.
 * Unmeasured cells are strictly blank `""` (never `0` or `—`).
 */
export function exportRunComparisonCsv(experiments = [], { includeBom = true } = {}) {
  const { columns, rows } = buildRunComparisonMatrix(experiments);
  const lines = [];

  const headerCells = ['Chỉ tiêu so sánh', ...columns.map((c) => `${c.code}${c.title ? ` - ${c.title}` : ''}`)];
  lines.push(headerCells.map(escapeCsvCell).join(','));

  for (const row of rows) {
    const cells = [
      row.label,
      ...columns.map((col) => {
        const val = row.getValue(col);
        return val === null || val === undefined ? '' : val;
      })
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return (includeBom ? '\uFEFF' : '') + lines.join('\r\n');
}
