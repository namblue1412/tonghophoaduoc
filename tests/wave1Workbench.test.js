import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTodayWorkbenchList,
  computeLiveReactionSeconds,
  createCheckpoint,
  evaluateCheckpoint,
  getExperimentSyncStatus,
  syncCheckpointsWithTimer
} from '../src/domain/labWorkbench.js';
import {
  buildExperimentsFromTemplate,
  createVersionedProtocolTemplate,
  findNonDefaultPurityReagents,
  readProtocolTemplates,
  writeProtocolTemplates
} from '../src/domain/protocolTemplates.js';
import {
  extractExperimentSummary,
  readAccountSummaryCache,
  writeAccountSummaryCache
} from '../src/services/summaryCache.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('Wave 1 Acceptance: 5 parallel reactions keep exact timers and due/overdue checkpoints after screen lock and reopen', () => {
  const t0 = Date.parse('2026-12-29T09:00:00.000Z');

  // Reaction A: Running for 20m prior + started current session at t0, checkpoint due in 10m
  const timerA = {
    status: 'running',
    lastStartTime: new Date(t0).toISOString(),
    intervals: [{ id: 'i1', durationSeconds: 1200 }]
  };
  const chkA = createCheckpoint({
    kind: 'tlc',
    offsetMinutes: 10,
    label: 'Chấm TLC sau 10 phút',
    reactionTimer: timerA,
    nowMs: t0
  });

  // Reaction B: Pinned + Running from t0, checkpoint due in 30m
  const timerB = {
    status: 'running',
    lastStartTime: new Date(t0).toISOString(),
    intervals: []
  };
  const chkB = createCheckpoint({
    kind: 'tlc',
    offsetMinutes: 30,
    label: 'Chấm TLC sau 30 phút',
    reactionTimer: timerB,
    nowMs: t0
  });

  // Reaction C: Running from t0, checkpoint due in 18m (will be due_soon at t0 + 16m)
  const timerC = {
    status: 'running',
    lastStartTime: new Date(t0).toISOString(),
    intervals: []
  };
  const chkC = createCheckpoint({
    kind: 'check',
    offsetMinutes: 18,
    label: 'Kiểm tra nhiệt độ hồi lưu',
    reactionTimer: timerC,
    nowMs: t0
  });

  // Reaction D: Started at t0 with 25m checkpoint, then paused at t0 + 10m
  const timerDStart = {
    status: 'running',
    lastStartTime: new Date(t0).toISOString(),
    intervals: []
  };
  const chkDInitial = createCheckpoint({
    kind: 'addition',
    offsetMinutes: 25,
    label: 'Nhỏ thêm thuốc thử',
    reactionTimer: timerDStart,
    nowMs: t0
  });
  const timerDPaused = {
    status: 'paused',
    lastStartTime: null,
    totalSeconds: 600,
    intervals: [{ id: 'd1', durationSeconds: 600 }]
  };
  const [chkDPaused] = syncCheckpointsWithTimer([chkDInitial], timerDPaused, t0 + 10 * 60 * 1000);

  // Reaction E: Workup / purification stage (timer stopped), wall-clock checkpoint due in 12m
  const timerE = {
    status: 'stopped',
    lastStartTime: null,
    intervals: [{ id: 'e1', durationSeconds: 7200 }]
  };
  const chkE = createCheckpoint({
    kind: 'workup',
    offsetMinutes: 12,
    label: 'Lọc kết tủa lạnh trên phễu Buchner',
    reactionTimer: timerE,
    nowMs: t0
  });

  const fiveReactions = [
    { id: 'EXP-A', code: 'SYN-A', title: 'Phản ứng A', status: 'running', pinned: false, reactionTimer: timerA, checkpoints: [chkA] },
    { id: 'EXP-B', code: 'SYN-B', title: 'Phản ứng B (Ghim)', status: 'running', pinned: true, reactionTimer: timerB, checkpoints: [chkB] },
    { id: 'EXP-C', code: 'SYN-C', title: 'Phản ứng C', status: 'running', pinned: false, reactionTimer: timerC, checkpoints: [chkC] },
    { id: 'EXP-D', code: 'SYN-D', title: 'Phản ứng D (Tạm dừng)', status: 'paused', pinned: false, reactionTimer: timerDPaused, checkpoints: [chkDPaused] },
    { id: 'EXP-E', code: 'SYN-E', title: 'Phản ứng E (Xử lý thô)', status: 'workup', pinned: false, reactionTimer: timerE, checkpoints: [chkE], nextAction: 'Gửi mẫu cắn chạy HPLC' }
  ];

  // Simulate locking phone screen for 16 minutes and reopening at t0 + 16m
  const tAfterUnlock = t0 + 16 * 60 * 1000;
  const board = buildTodayWorkbenchList(fiveReactions, { nowMs: tAfterUnlock });

  assert.equal(board.length, 5);
  // 1. Pinned SYN-B is #1, live timer = 960s (16m), remaining = 14m (840s)
  assert.equal(board[0].experiment.code, 'SYN-B');
  assert.equal(board[0].liveSeconds, 16 * 60);
  assert.equal(board[0].primaryCheckpoint.evaluation.remainingSeconds, 14 * 60);

  // 2. SYN-A (overdue by 6m = 360s) and SYN-E (overdue by 4m = 240s) rank right after pinned item, most overdue first!
  assert.equal(board[1].experiment.code, 'SYN-A');
  assert.equal(board[1].liveSeconds, 1200 + 16 * 60);
  assert.equal(board[1].primaryCheckpoint.evaluation.isOverdue, true);
  assert.equal(board[1].primaryCheckpoint.evaluation.overdueSeconds, 6 * 60);

  assert.equal(board[2].experiment.code, 'SYN-E');
  assert.equal(board[2].primaryCheckpoint.evaluation.isOverdue, true);
  assert.equal(board[2].primaryCheckpoint.evaluation.overdueSeconds, 4 * 60);
  assert.equal(board[2].nextActionText, 'Gửi mẫu cắn chạy HPLC');

  // 3. SYN-C is due_soon (2m = 120s left), ranked ahead of paused SYN-D
  assert.equal(board[3].experiment.code, 'SYN-C');
  assert.equal(board[3].primaryCheckpoint.evaluation.state, 'due_soon');
  assert.equal(board[3].primaryCheckpoint.evaluation.remainingSeconds, 2 * 60);

  // 4. Paused SYN-D froze cleanly at 10m elapsed with 15m remaining on its 25m reaction checkpoint
  assert.equal(board[4].experiment.code, 'SYN-D');
  assert.equal(computeLiveReactionSeconds(timerDPaused, tAfterUnlock), 600);
  assert.equal(board[4].primaryCheckpoint.evaluation.state, 'paused');
  assert.equal(board[4].primaryCheckpoint.evaluation.remainingSeconds, 15 * 60);

  // Resume SYN-D at tAfterUnlock -> remaining 15m re-anchors cleanly
  const timerDResumed = {
    ...timerDPaused,
    status: 'running',
    lastStartTime: new Date(tAfterUnlock).toISOString()
  };
  const [chkDResumed] = syncCheckpointsWithTimer([chkDPaused], timerDResumed, tAfterUnlock);
  const evalAfter5MoreMins = evaluateCheckpoint(chkDResumed, timerDResumed, tAfterUnlock + 5 * 60 * 1000);
  assert.equal(evalAfter5MoreMins.state, 'scheduled');
  assert.equal(evalAfter5MoreMins.remainingSeconds, 10 * 60);
});

test('Wave 1 Acceptance: Template & A/B/C series strip all measured weights/volumes/densities/notes and guard label purity', () => {
  const sourceExperiment = {
    id: 'EXP-SOURCE',
    code: 'SYN-01',
    title: 'Tổng hợp Coumarin chuẩn',
    projectName: 'Đề tài Coumarin',
    units: { mass: 'mg', mole: 'mmol' },
    targetMolecule: { name: '4-Methylumbelliferone', molecularFormula: 'C10H8O3', molecularWeight: '176.17' },
    equipment: [{ id: 'eq1', name: 'Bình cầu 50 mL', quantity: 1, checked: true, notes: 'Sấy khô' }],
    stoichiometry: [
      {
        id: 'r1',
        type: 'starting_material',
        name: 'Resorcinol',
        formula: 'C6H6O2',
        mw: '110.11',
        purity: '99',
        isLimiting: true,
        actualMass: '220.22',
        actualVolume: '',
        density: '1.27',
        moles: 1.98,
        eq: 1,
        notes: 'Cân lọ cũ ngày 10/12'
      },
      {
        id: 'r2',
        type: 'reagent',
        name: 'Ethyl acetoacetate',
        formula: 'C6H10O3',
        mw: '130.14',
        purity: '98',
        isLimiting: false,
        isLiquid: true,
        actualMass: '312.5',
        actualVolume: '0.30',
        density: '1.03',
        moles: 2.35,
        eq: 1.2,
        molarRatioInput: '1.2',
        notes: 'Hút bằng micropipet cũ'
      },
      {
        id: 'r3',
        type: 'solvent',
        name: 'Ethanol',
        mw: '46.07',
        purity: '99.5',
        concUnit: 'C%',
        concentration: '99.5',
        actualVolume: '15.0',
        density: '0.789',
        notes: 'Lọ dung môi bàn 2'
      }
    ],
    reactionTimer: {
      status: 'stopped',
      totalSeconds: 5400,
      temperature: '80°C',
      stirringSpeed: '600 rpm',
      intervals: [{ id: 'int-old', durationSeconds: 5400 }]
    },
    tlcTimeline: [{ id: 'tlc-old', minute: 30, images: { uv254: 'data:image/png;base64,AAAA' } }],
    workup: {
      quenching: 'Đổ vào đá lạnh',
      extractionSolvent: 'EtOAc 3x20 mL',
      crudeTubes: [{ id: 'ct1', tareMass: '1000', grossMass: '1250', crudeMass: 250 }],
      crudeMass: 250
    },
    columnAndYield: {
      columnParams: { eluentGradient: 'Hexan : EtOAc (4 : 1)' },
      fractionTlcPlates: [{ id: 'ft1', spottedFractions: 'F1-F5' }],
      eppendorfYield: { tubes: [{ id: 'ep1', tareMass: '1000', grossMass: '1180', productMass: 180 }], productMass: 180, yieldPercent: 51.5 }
    }
  };

  // Detect non-100% purity reagents requiring user confirmation
  const nonDefault = findNonDefaultPurityReagents(sourceExperiment);
  assert.equal(nonDefault.length, 2);

  // 1. Default template clone (user has NOT confirmed non-100% label purity)
  const [singleRun] = buildExperimentsFromTemplate({
    source: sourceExperiment,
    baseCode: 'SYN-02',
    baseTitle: 'Mẻ lặp lại',
    user: { uid: 'u1', email: 'a@lab.vn', displayName: 'Nam' }
  });

  assert.equal(singleRun.code, 'SYN-02');
  assert.equal(singleRun.equipment[0].checked, false);
  assert.equal(singleRun.tlcTimeline.length, 0);
  assert.equal(singleRun.reactionTimer.intervals.length, 0);
  assert.equal(singleRun.reactionTimer.totalSeconds, 0);
  assert.equal(singleRun.workup.crudeMass, 0);
  assert.equal(singleRun.columnAndYield.eppendorfYield.productMass, 0);

  for (const row of singleRun.stoichiometry) {
    assert.equal(row.actualMass, '', `actualMass must be blank on ${row.name}`);
    assert.equal(row.actualVolume, '', `actualVolume must be blank on ${row.name}`);
    assert.equal(row.density, '', `density must be blank on ${row.name}`);
    assert.equal(row.notes, '', `notes must be blank on ${row.name}`);
    assert.equal(row.purity, '100', `purity must default to 100% on ${row.name}`);
    assert.equal(row.moles, 0);
  }
  // Planned hints are preserved separately without polluting measured inputs
  assert.equal(singleRun.stoichiometry[0].plannedMass, '220.22');
  assert.equal(singleRun.stoichiometry[1].plannedRatio, '1.2');
  assert.equal(singleRun.stoichiometry[2].plannedVolume, '15.0');

  // 2. Parallel A / B / C solvent screening WITH explicitly confirmed label purities
  const abcRuns = buildExperimentsFromTemplate({
    source: sourceExperiment,
    baseCode: 'SYN-03',
    baseTitle: 'Khảo sát dung môi Pechmann',
    variantMode: true,
    variantAxis: 'solvent',
    variants: [
      { suffix: 'A', value: 'DCM' },
      { suffix: 'B', value: 'THF' },
      { suffix: 'C', value: 'DMF' }
    ],
    applyConfirmedLabelPurity: true,
    confirmedPuritiesById: { r1: '99', r2: '98' },
    user: { uid: 'u1', email: 'a@lab.vn', displayName: 'Nam' }
  });

  assert.equal(abcRuns.length, 3);
  assert.deepEqual(
    abcRuns.map((r) => r.code),
    ['SYN-03-A', 'SYN-03-B', 'SYN-03-C']
  );
  assert.ok(abcRuns[0].seriesId && abcRuns.every((r) => r.seriesId === abcRuns[0].seriesId));
  assert.equal(abcRuns[0].stoichiometry.find((r) => r.type === 'solvent').name, 'DCM');
  assert.equal(abcRuns[1].stoichiometry.find((r) => r.type === 'solvent').name, 'THF');
  assert.equal(abcRuns[2].stoichiometry.find((r) => r.type === 'solvent').name, 'DMF');
  assert.equal(abcRuns[0].stoichiometry[0].purity, '99');
  assert.equal(abcRuns[0].stoichiometry[1].purity, '98');
  assert.equal(abcRuns[0].stoichiometry[0].actualMass, '');

  // 3. Versioned template library increments v1 -> v2 immutably
  const storage = createMemoryStorage();
  const resV1 = createVersionedProtocolTemplate({
    experiment: sourceExperiment,
    existingTemplates: [],
    name: 'Quy trình Pechmann chuẩn',
    changeNote: 'Bản đầu tiên'
  });
  assert.equal(resV1.template.version, 1);

  const resV2 = createVersionedProtocolTemplate({
    experiment: sourceExperiment,
    existingTemplates: resV1.templates,
    name: 'Quy trình Pechmann chuẩn',
    changeNote: 'Tăng nhiệt độ 85°C'
  });
  assert.equal(resV2.template.version, 2);
  assert.equal(resV2.templates.length, 2);

  writeProtocolTemplates('u1', resV2.templates, storage);
  assert.equal(readProtocolTemplates('u1', storage).length, 2);
  assert.equal(readProtocolTemplates('u2', storage).length, 0);
});

test('Wave 1 Acceptance: Account summary cache strips heavy TLC images for <1s instant load and isolates accounts & sync badges', () => {
  const storage = createMemoryStorage();
  const bigFakeImage = 'data:image/jpeg;base64,' + 'A'.repeat(250_000);

  const heavyExp = {
    id: 'EXP-HEAVY-1',
    code: 'SYN-99',
    title: 'Phản ứng nhiều ảnh TLC',
    creatorId: 'user-alpha',
    status: 'running',
    pinned: true,
    revision: 4,
    updatedAt: '2026-12-29T10:00:00.000Z',
    reactionTimer: { status: 'running', lastStartTime: '2026-12-29T09:45:00.000Z', intervals: [] },
    tlcTimeline: [
      { id: 'p1', images: { uv254: bigFakeImage, uv365: bigFakeImage, reagent: bigFakeImage } },
      { id: 'p2', images: { uv254: bigFakeImage, uv365: bigFakeImage, reagent: bigFakeImage } }
    ],
    targetMolecule: {
      name: 'Target X',
      molecularWeight: '250.0',
      structureSvg: '<svg>' + 'S'.repeat(40_000) + '</svg>'
    },
    columnAndYield: {
      fractionTlcPlates: [{ id: 'fp1', images: { uv254: bigFakeImage } }],
      eppendorfYield: { productMass: 0.125, yieldPercent: 78.4 }
    }
  };

  const summary = extractExperimentSummary(heavyExp);
  const summaryJson = JSON.stringify(summary);
  assert.ok(summaryJson.length < 3000, `Expected lightweight summary < 3KB, got ${summaryJson.length}B`);
  assert.equal(summary._summaryOnly, true);
  assert.equal(summary._cachedTlcCount, 2);
  assert.equal(summary.tlcTimeline.length, 0);

  const tStart = performance.now();
  writeAccountSummaryCache('user-alpha', [heavyExp], storage, '2026-12-29T10:00:05.000Z');
  const loaded = readAccountSummaryCache('user-alpha', storage);
  const elapsedMs = performance.now() - tStart;

  assert.ok(elapsedMs < 100, `Summary cache read/write took ${elapsedMs}ms (target << 1000ms)`);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].code, 'SYN-99');
  assert.equal(loaded.items[0]._cachedTlcCount, 2);

  // Strict account isolation
  assert.equal(readAccountSummaryCache('user-beta', storage), null);

  // Per-experiment sync status distinction
  assert.equal(getExperimentSyncStatus({ id: '1' }).code, 'synced');
  assert.equal(getExperimentSyncStatus({ id: '1', demoPending: true }).code, 'local_saved');
  assert.equal(getExperimentSyncStatus({ id: '1' }, { isSavingNow: true }).code, 'local_saved');
  assert.equal(getExperimentSyncStatus({ id: '1', demoConflict: 'Xung đột tại title' }).code, 'conflict');
});
