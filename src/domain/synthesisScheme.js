import { asArray } from './experiment.js';
import { decimal, parseStrictDecimal, validateHplcAreaValue } from './chemistry.js';
import { formatDecimal } from './display.js';
import { buildRunComparisonMatrix } from './runComparison.js';
import { aggregateBatchReagentPreparation } from './chemicalLibrary.js';
import { collectAllUserSamples } from './sampleLineage.js';

// ============================================================================
// P1 #18 — ADVANCED MULTI-CRITERIA EXPERIMENT SEARCH & FILTERING
// ============================================================================

export function parseTemperatureCelsiusNumber(rawTemp = '') {
  const text = String(rawTemp || '').trim();
  if (!text) return null;
  if (/^\s*(rt|nhiệt độ phòng|phòng)\b/i.test(text) && !/\d/.test(text)) {
    return 25;
  }
  const m = text.match(/([+-]?\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const val = Number(m[1].replace(',', '.'));
  return Number.isFinite(val) ? val : null;
}

export function emptyAdvancedFilterState() {
  return {
    query: '',
    status: 'all',
    seriesId: 'all',
    projectKey: 'all',
    chemical: '',
    solvent: '',
    catalyst: '',
    tempMin: '',
    tempMax: '',
    yieldMin: '',
    yieldMax: '',
    dateFrom: '',
    dateTo: '',
    hasTlc: false,
    unpurifiedOnly: false,
    missingHplcOnly: false,
    optimalOnly: false,
    includeArchived: false
  };
}

export function hasActiveAdvancedFilters(filters = {}) {
  const base = emptyAdvancedFilterState();
  return Object.keys(base).some((k) => {
    if (k === 'status' || k === 'seriesId' || k === 'projectKey') return filters[k] && filters[k] !== 'all';
    if (typeof base[k] === 'boolean') return Boolean(filters[k]);
    return String(filters[k] ?? '').trim() !== '';
  });
}

export function filterExperimentsAdvanced(experiments = [], filters = {}) {
  const f = { ...emptyAdvancedFilterState(), ...(filters || {}) };
  const q = String(f.query || '').trim().toLowerCase();
  const chemQ = String(f.chemical || '').trim().toLowerCase();
  const solvQ = String(f.solvent || '').trim().toLowerCase();
  const catQ = String(f.catalyst || '').trim().toLowerCase();
  const tMinP = parseStrictDecimal(f.tempMin);
  const tMaxP = parseStrictDecimal(f.tempMax);
  const yMinP = parseStrictDecimal(f.yieldMin);
  const yMaxP = parseStrictDecimal(f.yieldMax);

  return asArray(experiments).filter((exp) => {
    if (!exp || exp.inTrash) return false;
    if (!f.includeArchived && exp.archived) return false;

    if (f.status && f.status !== 'all' && exp.status !== f.status) return false;
    if (f.seriesId && f.seriesId !== 'all' && exp.seriesId !== f.seriesId) return false;
    if (f.projectKey && f.projectKey !== 'all') {
      const pMatch = exp.projectId === f.projectKey || exp.projectName === f.projectKey;
      if (!pMatch) return false;
    }

    if (q) {
      const hay = [
        exp.code,
        exp.title,
        exp.projectName,
        exp.topicName,
        exp.seriesName,
        exp.conditionLabel,
        exp.researcher,
        exp.targetMolecule?.name
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    const stoich = asArray(exp.stoichiometry);

    if (chemQ) {
      const allChemNames = [
        exp.targetMolecule?.name,
        exp.targetMolecule?.molecularFormula,
        ...stoich.flatMap((r) => [r.name, r.formula, r.cas])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!allChemNames.includes(chemQ)) return false;
    }

    if (solvQ) {
      const solvents = stoich
        .filter((r) => r.type === 'solvent')
        .map((r) => r.name || '')
        .join(' ')
        .toLowerCase();
      if (!solvents.includes(solvQ)) return false;
    }

    if (catQ) {
      const cats = stoich
        .filter((r) => r.type === 'catalyst')
        .map((r) => r.name || '')
        .join(' ')
        .toLowerCase();
      if (!cats.includes(catQ)) return false;
    }

    if (tMinP.state === 'valid' || tMaxP.state === 'valid') {
      const tVal = parseTemperatureCelsiusNumber(exp.reactionTimer?.temperature);
      if (tVal == null) return false;
      if (tMinP.state === 'valid' && tVal < tMinP.value) return false;
      if (tMaxP.state === 'valid' && tVal > tMaxP.value) return false;
    }

    if (yMinP.state === 'valid' || yMaxP.state === 'valid') {
      const spcTubes = asArray(exp.columnAndYield?.eppendorfYield?.tubes).filter(
        (t) => (t.tag || 'spc') === 'spc' && decimal(t.grossMass) > decimal(t.tareMass) && decimal(t.grossMass) > 0
      );
      const yVal = spcTubes.length > 0 ? Number(exp.columnAndYield?.eppendorfYield?.yieldPercent) : null;
      if (yVal == null || !Number.isFinite(yVal)) return false;
      if (yMinP.state === 'valid' && yVal < yMinP.value) return false;
      if (yMaxP.state === 'valid' && yVal > yMaxP.value) return false;
    }

    if (f.dateFrom && String(exp.date || '') < f.dateFrom) return false;
    if (f.dateTo && String(exp.date || '') > f.dateTo) return false;

    if (f.hasTlc) {
      const tlcCount =
        (typeof exp._cachedTlcCount === 'number' ? exp._cachedTlcCount : asArray(exp.tlcTimeline).length) +
        asArray(exp.columnAndYield?.fractionTlcPlates).length;
      if (tlcCount === 0) return false;
    }

    if (f.unpurifiedOnly) {
      const prodMass = Number(exp.columnAndYield?.eppendorfYield?.productMass) || 0;
      if (prodMass > 0) return false;
    }

    if (f.missingHplcOnly) {
      const yieldData = exp.columnAndYield?.eppendorfYield || {};
      const hasHplcRec = asArray(exp.analytics?.records).some(
        (r) => String(r?.kind || '').toUpperCase() === 'HPLC'
      );
      const hplcCheck = validateHplcAreaValue(yieldData.purityHplc, {
        isConfirmed: Boolean(yieldData.hplcConfirmed),
        hasHplcAnalytics: hasHplcRec
      });
      if (hplcCheck.state === 'valid') return false;
    }

    if (f.optimalOnly && !exp.optimalCondition?.isOptimal) return false;

    return true;
  });
}

// ============================================================================
// P2 #20 — MULTI-STEP & BRANCHED SYNTHESIS SCHEME GRAPH + ROUTE YIELD
// ============================================================================

/**
 * Builds a multi-step, multi-branch synthesis graph from linked experiments and samples:
 * Edges come from:
 *  1. `stoichiometry[].sourceSampleRef` (`{ experimentId, sampleId, sampleCode }`)
 *  2. Explicit `stepPredecessorIds` (`[{ experimentId, sampleId, role }]`)
 *
 * Detects cycles (DFS coloring) and missing upstream sources, and computes Overall Route Yield
 * ONLY along an unambiguous linear path with valid isolated yields and stoichiometric coefficients!
 */
export function buildSynthesisSchemeGraph(experiments = []) {
  const active = asArray(experiments).filter((e) => e && !e.inTrash);
  const byId = new Map(active.map((e) => [e.id, e]));

  const nodes = active.map((exp) => {
    const yieldData = exp.columnAndYield?.eppendorfYield || {};
    const spcMeasured = asArray(yieldData.tubes).some(
      (t) => (t.tag || 'spc') === 'spc' && decimal(t.grossMass) > decimal(t.tareMass) && decimal(t.grossMass) > 0
    );
    const isolatedYield =
      spcMeasured && Number(yieldData.productMass) > 0 && Number(yieldData.yieldPercent) > 0
        ? Number(yieldData.yieldPercent)
        : null;

    return {
      id: exp.id,
      code: exp.code || exp.id,
      title: exp.title || '',
      targetName: exp.targetMolecule?.name || '',
      targetFormula: exp.targetMolecule?.molecularFormula || '',
      targetMW: exp.targetMolecule?.molecularWeight || '',
      productMass: spcMeasured ? Number(yieldData.productMass) : null,
      massUnit: exp.units?.mass || 'g',
      isolatedYield,
      samples: asArray(exp.samples),
      isOptimal: Boolean(exp.optimalCondition?.isOptimal),
      experiment: exp
    };
  });

  const edges = [];
  const missingSources = [];
  const seenEdges = new Set();

  for (const exp of active) {
    // 1. Links from stoichiometry rows using self-synthesized product/sample
    for (const row of asArray(exp.stoichiometry)) {
      const ref = row.sourceSampleRef;
      if (!ref?.experimentId) continue;
      const upstream = byId.get(ref.experimentId);
      if (!upstream) {
        missingSources.push({
          downstreamId: exp.id,
          downstreamCode: exp.code || exp.id,
          missingExperimentId: ref.experimentId,
          missingCode: ref.experimentCode || ref.sampleCode || ref.experimentId,
          reagentName: row.name || ''
        });
        continue;
      }
      const edgeKey = `${ref.experimentId}->${exp.id}:${ref.sampleId || row.id}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);
      edges.push({
        id: edgeKey,
        fromExperimentId: ref.experimentId,
        fromCode: upstream.code || upstream.id,
        toExperimentId: exp.id,
        toCode: exp.code || exp.id,
        sampleId: ref.sampleId || null,
        sampleCode: ref.sampleCode || '',
        reagentRowId: row.id,
        isLimitingInput: Boolean(row.isLimiting),
        stoichCoefficient: decimal(row.stoichCoefficient ?? 1, 1)
      });
    }

    // 2. Explicit stepPredecessors array if user linked steps manually in Synthesis Scheme UI
    for (const pred of asArray(exp.stepPredecessors)) {
      const fromId = typeof pred === 'string' ? pred : pred?.experimentId;
      if (!fromId) continue;
      const upstream = byId.get(fromId);
      if (!upstream) {
        missingSources.push({
          downstreamId: exp.id,
          downstreamCode: exp.code || exp.id,
          missingExperimentId: fromId,
          missingCode: pred?.experimentCode || fromId,
          reagentName: ''
        });
        continue;
      }
      const edgeKey = `${fromId}->${exp.id}:manual`;
      if ([...seenEdges].some((k) => k.startsWith(`${fromId}->${exp.id}:`))) continue;
      seenEdges.add(edgeKey);
      edges.push({
        id: edgeKey,
        fromExperimentId: fromId,
        fromCode: upstream.code || upstream.id,
        toExperimentId: exp.id,
        toCode: exp.code || exp.id,
        sampleId: pred?.sampleId || null,
        sampleCode: pred?.sampleCode || '',
        reagentRowId: null,
        isLimitingInput: pred?.isLimitingInput !== false,
        stoichCoefficient: 1
      });
    }
  }

  // Cycle detection via 3-color DFS
  const adj = new Map();
  const incomingByNode = new Map();
  for (const n of nodes) {
    adj.set(n.id, []);
    incomingByNode.set(n.id, []);
  }
  for (const e of edges) {
    adj.get(e.fromExperimentId)?.push(e);
    incomingByNode.get(e.toExperimentId)?.push(e);
  }

  const color = new Map(); // 0=unvisited, 1=visiting, 2=done
  const cycleNodeIds = new Set();

  function dfs(u, stack) {
    color.set(u, 1);
    stack.push(u);
    for (const edge of adj.get(u) || []) {
      const v = edge.toExperimentId;
      const c = color.get(v) || 0;
      if (c === 1) {
        const idx = stack.indexOf(v);
        for (let i = Math.max(0, idx); i < stack.length; i++) cycleNodeIds.add(stack[i]);
      } else if (c === 0) {
        dfs(v, stack);
      }
    }
    stack.pop();
    color.set(u, 2);
  }

  for (const n of nodes) {
    if (!color.get(n.id)) dfs(n.id, []);
  }

  const hasCycle = cycleNodeIds.size > 0;

  // Assign topological step depth (0 for root starting steps) when acyclic
  const stepDepthById = new Map();
  if (!hasCycle) {
    const calcDepth = (id, memo = new Set()) => {
      if (stepDepthById.has(id)) return stepDepthById.get(id);
      if (memo.has(id)) return 0;
      memo.add(id);
      const inc = incomingByNode.get(id) || [];
      const d = inc.length === 0 ? 1 : 1 + Math.max(...inc.map((e) => calcDepth(e.fromExperimentId, memo)));
      stepDepthById.set(id, d);
      return d;
    };
    for (const n of nodes) calcDepth(n.id);
  }

  const enrichedNodes = nodes.map((n) => ({
    ...n,
    stepNumber: stepDepthById.get(n.id) || 1,
    inCycle: cycleNodeIds.has(n.id),
    incomingCount: (incomingByNode.get(n.id) || []).length,
    outgoingCount: (adj.get(n.id) || []).length
  }));

  return {
    nodes: enrichedNodes,
    edges,
    hasCycle,
    cycleNodeIds: [...cycleNodeIds],
    missingSources
  };
}

/**
 * Computes Overall Multi-Step Synthesis Yield ending at `targetExperimentId` ONLY when:
 * 1. Graph has no cycle along the ancestor chain.
 * 2. There are no missing upstream sources along the chain.
 * 3. Every step along the linear limiting-reagent route has a single unambiguous upstream step
 *    (convergent multi-branch inputs require explicit longest-linear-sequence selection rather than
 *    blindly multiplying branch yields!), valid measured isolated yield (> 0), and valid stoichiometry basis.
 */
export function computeOverallRouteYield(graph, targetExperimentId) {
  if (!graph || !targetExperimentId) {
    return { computable: false, yieldPercent: null, reason: 'Chọn bước đích để tính hiệu suất toàn tuyến.' };
  }
  if (graph.hasCycle) {
    return {
      computable: false,
      yieldPercent: null,
      reason: 'Phát hiện vòng lặp trong sơ đồ tổng hợp — cần gỡ liên kết vòng trước khi tính hiệu suất toàn tuyến.'
    };
  }

  const nodeMap = new Map(asArray(graph.nodes).map((n) => [n.id, n]));
  const targetNode = nodeMap.get(targetExperimentId);
  if (!targetNode) {
    return { computable: false, yieldPercent: null, reason: 'Không tìm thấy phản ứng đích.' };
  }

  const path = [];
  let cursor = targetNode;
  const visited = new Set();

  while (cursor) {
    if (visited.has(cursor.id)) {
      return { computable: false, yieldPercent: null, reason: 'Phát hiện vòng lặp liên kết.' };
    }
    visited.add(cursor.id);
    path.unshift(cursor);

    const missingHere = asArray(graph.missingSources).find((m) => m.downstreamId === cursor.id);
    if (missingHere) {
      return {
        computable: false,
        yieldPercent: null,
        reason: `Bước ${cursor.code} thiếu nguồn phản ứng tiền chất (${missingHere.missingCode}).`
      };
    }

    const incoming = asArray(graph.edges).filter((e) => e.toExperimentId === cursor.id);
    if (incoming.length === 0) break;

    if (incoming.length > 1) {
      // Convergent branch: only follow if strictly ONE incoming edge is marked as the limiting reagent sequence
      const limitingEdges = incoming.filter((e) => e.isLimitingInput);
      if (limitingEdges.length !== 1) {
        return {
          computable: false,
          yieldPercent: null,
          reason: `Bước hội tụ ${cursor.code} có ${incoming.length} nhánh tiền chất — không nhân tùy tiện hiệu suất các nhánh song song. Hãy đánh dấu đúng 1 tiền chất làm chất giới hạn của chuỗi chính (LLS).`
        };
      }
      cursor = nodeMap.get(limitingEdges[0].fromExperimentId) || null;
    } else {
      if (!incoming[0].isLimitingInput) {
        return {
          computable: false,
          yieldPercent: null,
          reason: `Ở bước ${cursor.code}, tiền chất ${incoming[0].fromCode} không phải là chất giới hạn nên chưa đủ cơ sở nhân hiệu suất tuyến tính.`
        };
      }
      cursor = nodeMap.get(incoming[0].fromExperimentId) || null;
    }
  }

  if (path.length < 2) {
    return {
      computable: false,
      yieldPercent: null,
      steps: path.map((n) => n.code),
      reason: 'Cần chuỗi từ 2 bước liên kết trở lên để tính hiệu suất toàn tuyến.'
    };
  }

  for (const stepNode of path) {
    if (stepNode.isolatedYield == null || !(stepNode.isolatedYield > 0)) {
      return {
        computable: false,
        yieldPercent: null,
        steps: path.map((n) => n.code),
        reason: `Bước ${stepNode.code} chưa có số cân sản phẩm tinh chế & hiệu suất hợp lệ (không coi dữ liệu thiếu là 0%).`
      };
    }
  }

  const ratioProduct = path.reduce((acc, stepNode) => acc * (stepNode.isolatedYield / 100), 1);
  return {
    computable: true,
    yieldPercent: ratioProduct * 100,
    steps: path.map((n) => ({
      id: n.id,
      code: n.code,
      isolatedYield: n.isolatedYield
    })),
    reason: ''
  };
}

// ============================================================================
// P2 #21 — EXCEL (.XLS SPREADSHEETML) & WORD (.DOC) RESEARCH EXPORTS
// ============================================================================

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Exports the Run Comparison Matrix to native Excel 2003 SpreadsheetML XML (`.xls`)
 * using explicit `<Data ss:Type="String">` on reaction codes (preserving leading zeros like `01`, `D1-01`),
 * UTF-8 Vietnamese labels, units, and blank cells for unmeasured data.
 */
export function exportRunComparisonExcelXml(experiments = [], { title = 'So sánh kết quả khảo sát Hóa Dược' } = {}) {
  const matrix = buildRunComparisonMatrix(experiments);

  const headerCellsXml = [
    `<Cell ss:StyleID="sHeader"><Data ss:Type="String">Chỉ tiêu thực nghiệm</Data></Cell>`,
    ...matrix.columns.map(
      (col) =>
        `<Cell ss:StyleID="sHeader"><Data ss:Type="String">${escapeXml(col.code)}${
          col.title ? ` - ${escapeXml(col.title)}` : ''
        }</Data></Cell>`
    )
  ].join('');

  const bodyRowsXml = matrix.rows
    .map((row) => {
      const cells = [
        `<Cell ss:StyleID="sRowHead"><Data ss:Type="String">${escapeXml(row.label)}</Data></Cell>`,
        ...matrix.columns.map((col) => {
          const val = row.getValue(col);
          if (val === null || val === undefined || val === '') {
            return `<Cell ss:StyleID="sCell"><Data ss:Type="String"></Data></Cell>`;
          }
          return `<Cell ss:StyleID="sCell"><Data ss:Type="String">${escapeXml(val)}</Data></Cell>`;
        })
      ].join('');
      return `<Row>${cells}</Row>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Font ss:FontName="Arial" ss:Size="10"/>
  </Style>
  <Style ss:ID="sTitle">
   <Font ss:FontName="Arial" ss:Size="13" ss:Bold="1"/>
  </Style>
  <Style ss:ID="sHeader">
   <Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0F172A" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="sRowHead">
   <Font ss:FontName="Arial" ss:Size="10" ss:Bold="1"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="sCell">
   <Font ss:FontName="Arial" ss:Size="10"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="SoSanhKhaoSat">
  <Table>
   <Row><Cell ss:StyleID="sTitle"><Data ss:Type="String">${escapeXml(title)}</Data></Cell></Row>
   <Row>${headerCellsXml}</Row>
   ${bodyRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;
}

/**
 * Exports a comprehensive Word-compatible (`.doc` HTML/MIME) Research Topic Dossier
 * containing: Topic Overview, Synthesis Route & Overall Yield, Side-by-Side Run Comparison,
 * Batch Reagent Ledger, Sample Lineage & Remaining Mass Ledger, and Optimal Conditions
 * (strictly excluding edit/audit history per GLP report requirement!).
 */
export function exportTopicResearchWordHtml({
  topicTitle = 'BÁO CÁO TỔNG HỢP ĐỀ TÀI NGHIÊN CỨU HÓA DƯỢC',
  researcher = '',
  experiments = []
} = {}) {
  const active = asArray(experiments).filter((e) => e && !e.inTrash);
  const matrix = buildRunComparisonMatrix(active);
  const prep = aggregateBatchReagentPreparation(active, { displayMassUnit: 'mg' });
  const samples = collectAllUserSamples(active);
  const graph = buildSynthesisSchemeGraph(active);
  const terminalNodes = graph.nodes.filter((n) => n.outgoingCount === 0 && n.incomingCount > 0);
  const routeSummaries = terminalNodes.map((n) => ({
    targetCode: n.code,
    route: computeOverallRouteYield(graph, n.id)
  }));

  const optimalRuns = active.filter((e) => e.optimalCondition?.isOptimal);

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="vi">
<head>
<meta charset="UTF-8" />
<title>${escapeXml(topicTitle)}</title>
<style>
  @page { size: A4 landscape; margin: 1.5cm; }
  body { font-family: "Times New Roman", Arial, serif; font-size: 11pt; color: #0f172a; line-height: 1.4; }
  h1 { font-size: 16pt; margin-bottom: 4pt; text-transform: uppercase; }
  h2 { font-size: 13pt; margin-top: 16pt; margin-bottom: 6pt; border-bottom: 1px solid #cbd5e1; padding-bottom: 3pt; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12pt; font-size: 9.5pt; }
  thead { display: table-header-group; }
  th, td { border: 1px solid #64748b; padding: 5pt 6pt; vertical-align: top; text-align: left; }
  th { background-color: #f1f5f9; font-weight: bold; }
  .mono { font-family: Consolas, "Courier New", monospace; }
</style>
</head>
<body>
  <h1>${escapeXml(topicTitle)}</h1>
  <p><strong>Người nghiên cứu:</strong> ${escapeXml(researcher || active[0]?.researcher || '—')} · <strong>Ngày xuất báo cáo:</strong> ${escapeXml(new Date().toLocaleDateString('vi-VN'))} · <strong>Tổng số phản ứng:</strong> ${active.length}</p>

  ${
    optimalRuns.length > 0
      ? `<h2>1. Điều kiện phản ứng tối ưu đã lựa chọn</h2>
  <table>
    <thead><tr><th>Mã mẻ</th><th>Điều kiện khảo sát</th><th>Hiệu suất SPC (%)</th><th>HPLC (area%)</th><th>Lý do chọn tối ưu</th></tr></thead>
    <tbody>
      ${optimalRuns
        .map((e) => {
          const col = matrix.columns.find((c) => c.id === e.id);
          return `<tr>
            <td class="mono"><strong>${escapeXml(e.code)}</strong></td>
            <td>${escapeXml(e.conditionLabel || e.title)}</td>
            <td class="mono">${col?.isolatedYieldPercent != null ? formatDecimal(col.isolatedYieldPercent) : ''}</td>
            <td class="mono">${col?.hplcAreaPercent != null ? formatDecimal(col.hplcAreaPercent) : ''}</td>
            <td>${escapeXml(e.optimalCondition?.reason || '—')}</td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>`
      : ''
  }

  <h2>2. Bảng so sánh kết quả thực nghiệm</h2>
  <table>
    <thead>
      <tr>
        <th>Chỉ tiêu thực nghiệm</th>
        ${matrix.columns.map((c) => `<th class="mono">${escapeXml(c.code)}<br/><span>${escapeXml(c.title)}</span></th>`).join('')}
      </tr>
    </thead>
    <tbody>
      ${matrix.rows
        .map(
          (row) => `<tr>
        <th>${escapeXml(row.label)}</th>
        ${matrix.columns
          .map((col) => {
            const val = row.getValue(col);
            return `<td class="${row.numeric ? 'mono' : ''}">${val != null ? escapeXml(val) : ''}</td>`;
          })
          .join('')}
      </tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>3. Sơ đồ chuỗi tổng hợp &amp; Hiệu suất toàn tuyến</h2>
  ${
    graph.edges.length === 0
      ? `<p>Chưa có liên kết chuỗi nhiều bước giữa các phản ứng trong tập đã chọn.</p>`
      : `<ul>
      ${graph.edges
        .map(
          (e) =>
            `<li>Bước <strong class="mono">${escapeXml(e.fromCode)}</strong> ${
              e.sampleCode ? `(Mẫu <span class="mono">${escapeXml(e.sampleCode)}</span>)` : ''
            } &rarr; Bước <strong class="mono">${escapeXml(e.toCode)}</strong></li>`
        )
        .join('')}
    </ul>
    ${routeSummaries
      .map((rs) =>
        rs.route.computable
          ? `<p><strong>Hiệu suất toàn tuyến đến ${escapeXml(rs.targetCode)}:</strong> <span class="mono">${formatDecimal(
              rs.route.yieldPercent
            )}%</span> (${rs.route.steps.map((s) => `${escapeXml(s.code)}: ${formatDecimal(s.isolatedYield)}%`).join(' &times; ')})</p>`
          : `<p><strong>Tuyến đến ${escapeXml(rs.targetCode)}:</strong> Chưa tính tự động — ${escapeXml(rs.route.reason)}</p>`
      )
      .join('')}`
  }

  <h2>4. Sổ mẫu truy xuất nguồn gốc &amp; Lượng mẫu còn lại (${samples.length} mẫu)</h2>
  ${
    samples.length === 0
      ? `<p>Chưa có mẫu đăng ký.</p>`
      : `<table>
      <thead><tr><th>Mã mẫu</th><th>Phản ứng gốc</th><th>Nguồn phân đoạn / ống</th><th>Lượng ban đầu</th><th>Đã dùng bước sau</th><th>Lượng còn lại</th><th>Vị trí lưu</th><th>Trạng thái phổ</th></tr></thead>
      <tbody>
        ${samples
          .map(
            (entry) => `<tr>
            <td class="mono"><strong>${escapeXml(entry.sample.sampleCode)}</strong></td>
            <td class="mono">${escapeXml(entry.experiment?.code || '')}</td>
            <td>${escapeXml(
              entry.pooledGroup
                ? `${entry.pooledGroup.name} (${entry.fractionNumbers.map((n) => `F${n}`).join(', ')})`
                : entry.sample.label
            )}</td>
            <td class="mono">${entry.sample.initialAmount ? `${escapeXml(formatDecimal(entry.sample.initialAmount))} ${escapeXml(entry.sample.amountUnit)}` : ''}</td>
            <td class="mono">${entry.sample.totalConsumedAmount ? `${escapeXml(formatDecimal(entry.sample.totalConsumedAmount))} ${escapeXml(entry.sample.amountUnit)}` : ''}</td>
            <td class="mono">${entry.sample.remainingAmount ? `${escapeXml(formatDecimal(entry.sample.remainingAmount))} ${escapeXml(entry.sample.amountUnit)}` : ''}</td>
            <td>${escapeXml(entry.sample.storageLocation || '')}</td>
            <td>${escapeXml(entry.linkedAnalytics.map((a) => `${a.kind}: ${a.found}`).join('; ') || entry.sample.analysisStatus)}</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`
  }

  <h2>5. Tổng hợp lượng hóa chất tiêu thụ / kế hoạch toàn loạt</h2>
  <table>
    <thead><tr><th>Hóa chất</th><th>CTPT</th><th>MW</th><th>Độ sạch (%)</th><th>Tổng dự kiến</th><th>Tổng thực cân/đong</th><th>Đơn vị</th></tr></thead>
    <tbody>
      ${prep.items
        .map(
          (item) => `<tr>
          <td>${escapeXml(item.name)}</td>
          <td>${escapeXml(item.formula)}</td>
          <td class="mono">${item.mw ? escapeXml(formatDecimal(item.mw)) : ''}</td>
          <td class="mono">${escapeXml(item.purity)}</td>
          <td class="mono">${item.plannedTotal > 0 ? escapeXml(formatDecimal(item.plannedTotal)) : ''}</td>
          <td class="mono">${item.actualTotal > 0 ? escapeXml(formatDecimal(item.actualTotal)) : ''}</td>
          <td>${escapeXml(item.unit)}</td>
        </tr>`
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;
}
