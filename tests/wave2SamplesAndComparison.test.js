import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeQrMatrix, renderQrCodeSvg } from '../src/domain/qrCodeSvg.js';
import {
  buildSampleQrPayload,
  createSampleRecord,
  findSamplesByQuery,
  parseSampleLookupQuery,
  prepareHplcAnalyticsSync,
  resolveSampleFullLineage,
  traceLineageFromAnalyticalRecord
} from '../src/domain/sampleLineage.js';
import { sortReactionTlcNewestFirst } from '../src/domain/tlcSort.js';
import {
  buildRunComparisonMatrix,
  exportRunComparisonCsv,
  extractComparableRfByEluent,
  normalizeEluentKey
} from '../src/domain/runComparison.js';
import { createCloudSync } from '../src/services/cloudSync.js';
import { deriveExperiment } from '../src/domain/experiment.js';
import { getExperimentSyncStatus } from '../src/domain/labWorkbench.js';
import { extractExperimentSummary } from '../src/services/summaryCache.js';

test('Wave 2 QR Offline Encoder: generates deterministic ISO 18004 QR SVG with zero external URLs and parses QR/text codes', () => {
  const payload = buildSampleQrPayload({ sampleCode: 'syn04-gop1' }, 'syn-04');
  assert.equal(payload, 'MEDCHEM:SYN04-GOP1|EXP:SYN-04');

  const qr = encodeQrMatrix(payload);
  assert.ok(qr.size >= 25 && qr.size <= 41, `unexpected QR size ${qr.size}`);
  assert.equal(qr.matrix.length, qr.size);
  assert.equal(qr.matrix[0].length, qr.size);

  // Verify 7x7 finder pattern outer corners and center dark module (3,3) at all 3 corners
  for (const [r0, c0] of [
    [0, 0],
    [0, qr.size - 7],
    [qr.size - 7, 0]
  ]) {
    assert.equal(qr.matrix[r0][c0], 1);
    assert.equal(qr.matrix[r0][c0 + 6], 1);
    assert.equal(qr.matrix[r0 + 6][c0], 1);
    assert.equal(qr.matrix[r0 + 3][c0 + 3], 1);
    assert.equal(qr.matrix[r0 + 1][c0 + 1], 0);
  }

  const svg = renderQrCodeSvg(payload, { size: 160 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(!svg.includes('https://'), 'QR SVG must not reference any external https URL');
  assert.deepEqual(encodeQrMatrix(payload).matrix, qr.matrix, 'QR matrix must be deterministic');

  // Verify lookup parser handles full QR payload, URL hash, and manual typed fallback code
  assert.equal(parseSampleLookupQuery(payload), 'SYN04-GOP1');
  assert.equal(
    parseSampleLookupQuery('https://medchem.local/#sample=syn04-gop1'),
    'SYN04-GOP1'
  );
  assert.equal(parseSampleLookupQuery('  syn04-gop1 '), 'SYN04-GOP1');
});

test('Wave 2 Primary Acceptance: reverse traceability from an HPLC result back to exact Sample -> Pooled Group -> Fraction Tubes -> Initial Reaction', () => {
  let exp = deriveExperiment({
    id: 'exp-syn04',
    code: 'SYN-04',
    title: 'Tổng hợp dẫn xuất Coumarin-3-carboxamide',
    date: '2026-12-29',
    status: 'completed',
    projectName: 'Kháng viêm Coumarin',
    seriesId: 'SER-COUM-01',
    seriesName: 'Khảo sát xúc tác EDC/HOBt',
    units: { mass: 'g', mole: 'mmol' },
    workup: {
      crudeMass: 0.145,
      residueAppearance: 'Dầu đặc màu vàng nhạt',
      crudeTubes: [
        {
          id: 'crude-1',
          label: 'Bình cầu cắn thô 1',
          tareMass: '25.1000',
          grossMass: '25.2450',
          crudeMass: 0.145
        }
      ]
    },
    columnAndYield: {
      fractions: Array.from({ length: 15 }, (_, idx) => ({
        number: idx + 1,
        tag: idx + 1 >= 8 && idx + 1 <= 12 ? 'spc' : 'empty'
      })),
      fractionTlcPlates: [
        {
          id: 'ftlc-1',
          spottedFractions: 'F1, F3, F5',
          eluent: 'Hexan : EtOAc (3 : 1)'
        },
        {
          id: 'ftlc-2',
          spottedFractions: 'F6, F8, F10, F12',
          eluent: 'Hexan : EtOAc (3 : 1)'
        }
      ],
      fractionGroups: [
        {
          id: 'group-spc-1',
          name: 'Mẫu gộp SPC F8–F12',
          tag: 'spc',
          fractionNumbers: [8, 9, 10, 11, 12],
          tlc: {
            eluent: 'Hexan : EtOAc (3 : 1)',
            purityVerdict: 'pure'
          }
        }
      ],
      eppendorfYield: {
        productMass: 0.0842,
        tubes: [
          {
            id: 'epp-spc-1',
            label: 'Ống Eppendorf SPC 1',
            tag: 'spc',
            tareMass: '1.0500',
            grossMass: '1.1342',
            productMass: 0.0842
          }
        ]
      }
    },
    samples: [],
    analytics: { records: [] }
  });

  // Create samples at all 4 lab origin stages
  const rxnSample = createSampleRecord({ experiment: exp, originType: 'reaction' });
  exp = { ...exp, samples: [...exp.samples, rxnSample] };
  assert.equal(rxnSample.sampleCode, 'SYN04-RX1');

  const crudeSample = createSampleRecord({
    experiment: exp,
    originType: 'crude',
    crudeTubeId: 'crude-1'
  });
  exp = { ...exp, samples: [...exp.samples, crudeSample] };
  assert.equal(crudeSample.sampleCode, 'SYN04-THO1');
  assert.equal(crudeSample.initialAmount, '0.145');

  const poolSample = createSampleRecord({
    experiment: exp,
    originType: 'fraction_pool',
    groupId: 'group-spc-1',
    storageLocation: 'Khay HPLC số 2 - Ô B4',
    analysisStatus: 'submitted_hplc'
  });
  exp = { ...exp, samples: [...exp.samples, poolSample] };
  assert.equal(poolSample.sampleCode, 'SYN04-GOP1');
  assert.deepEqual(poolSample.lineage.fractionNumbers, [8, 9, 10, 11, 12]);

  const purifiedSample = createSampleRecord({
    experiment: exp,
    originType: 'purified',
    eppendorfTubeId: 'epp-spc-1',
    storageLocation: 'Tủ âm -20°C · Hộp A1'
  });
  exp = { ...exp, samples: [...exp.samples, purifiedSample] };
  assert.equal(purifiedSample.sampleCode, 'SYN04-SPC1');
  // Purified SPC sample automatically links back to the SPC pooled fraction group and tubes
  assert.equal(purifiedSample.lineage.groupId, 'group-spc-1');
  assert.deepEqual(purifiedSample.lineage.fractionNumbers, [8, 9, 10, 11, 12]);

  // Attach HPLC analytical result to the pooled sample
  const hplcRecord = {
    id: 'an-hplc-001',
    kind: 'HPLC',
    sampleId: poolSample.sampleCode,
    sampleRefId: poolSample.id,
    method: 'C18 (250x4.6mm), ACN:H2O 65:35, UV 254 nm',
    expected: '1 peak chính >= 95%',
    found: '98,6% area (tR = 6,42 phút)',
    observedAt: '2026-12-29T15:30:00.000Z'
  };
  exp = deriveExperiment({
    ...exp,
    samples: exp.samples.map((s) =>
      s.id === poolSample.id ? { ...s, analysisStatus: 'analyzed' } : s
    ),
    analytics: { records: [hplcRecord] }
  });

  // ACCEPTANCE CHECK: Start strictly from the HPLC analytical record ID and trace backward
  const traced = traceLineageFromAnalyticalRecord([exp], 'an-hplc-001');
  assert.ok(traced, 'Must trace lineage from HPLC record');
  assert.equal(traced.analyticalRecord.id, 'an-hplc-001');
  assert.equal(traced.sample.sampleCode, 'SYN04-GOP1');
  assert.equal(traced.pooledGroup.id, 'group-spc-1');
  assert.equal(traced.pooledGroup.name, 'Mẫu gộp SPC F8–F12');
  assert.deepEqual(traced.fractionNumbers, [8, 9, 10, 11, 12]);
  assert.deepEqual(
    traced.relatedFractionTlcPlates.map((p) => p.id),
    ['ftlc-2']
  );
  assert.equal(traced.experiment.id, 'exp-syn04');
  assert.equal(traced.experiment.code, 'SYN-04');

  // Verify QR scan lookup and human-readable text code fallback both open the exact sample
  const qrPayload = buildSampleQrPayload(poolSample, exp.code);
  const byQr = findSamplesByQuery([exp], qrPayload);
  assert.equal(byQr.length, 1);
  assert.equal(byQr[0].sample.id, poolSample.id);

  const byManualText = findSamplesByQuery([exp], 'syn04-spc1');
  assert.equal(byManualText.length, 1);
  const spcLineage = resolveSampleFullLineage(byManualText[0].sample, exp);
  assert.equal(spcLineage.eppendorfTube.id, 'epp-spc-1');
  assert.equal(spcLineage.pooledGroup.id, 'group-spc-1');
  assert.deepEqual(spcLineage.fractionNumbers, [8, 9, 10, 11, 12]);
});

test('Wave 2 Primary Acceptance: two devices editing the same field concurrently preserve local draft and surface conflict dialog before overwriting', async () => {
  const user = {
    uid: 'user-chem-01',
    email: 'chemist@medchem.edu.vn',
    displayName: 'Nguyễn Huy Nam'
  };

  // Shared in-memory cloud database
  const cloudStore = new Map();
  const subscribers = new Set();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  const initialCloudExp = deriveExperiment({
    id: 'exp-conflict-01',
    code: 'SYN-08',
    title: 'Phản ứng Ester hóa song song',
    creatorId: user.uid,
    creatorEmail: user.email,
    revision: 1,
    lastClientId: 'seed-client',
    clientSwitchCount: 0,
    workup: {
      quenching: 'Chưa xử lý',
      extractionSolvent: 'EtOAc (3 x 20 mL)',
      crudeMass: 0
    }
  });
  cloudStore.set(initialCloudExp.id, clone(initialCloudExp));

  const createDriver = () => ({
    read: async (id) => clone(cloudStore.get(id) || null),
    readAll: async () => [...cloudStore.values()].map(clone),
    refresh: async () => [...cloudStore.values()].map(clone),
    subscribe: (cb) => {
      subscribers.add(cb);
      cb([...cloudStore.values()].map(clone));
      return () => subscribers.delete(cb);
    },
    transaction: async (id, updater) => {
      const current = clone(cloudStore.get(id) || null);
      const next = updater(current);
      cloudStore.set(id, clone(next));
      return clone(next);
    }
  });

  const createDraftStore = () => {
    const map = new Map();
    return {
      all: async () => [...map.values()].map(clone),
      put: async (draft) => {
        map.set(draft.id, clone(draft));
      },
      delete: async (id) => {
        map.delete(id);
      }
    };
  };

  const draftsWeb = createDraftStore();
  const draftsPhone = createDraftStore();

  const webSync = createCloudSync({
    driver: createDriver(),
    drafts: draftsWeb,
    getUser: () => user,
    online: () => true,
    clientId: 'device-mac-web',
    saveDebounceMs: 0
  });

  const phoneSync = createCloudSync({
    driver: createDriver(),
    drafts: draftsPhone,
    getUser: () => user,
    online: () => true,
    clientId: 'device-iphone-bench',
    saveDebounceMs: 0
  });

  let phoneLatestList = [];
  const stopPhone = phoneSync.subscribe((records) => {
    phoneLatestList = records;
  }, user.uid);

  const staleBaseOnBothDevices = clone(initialCloudExp);

  // Device 1 (Mac Web) saves an edit to workup.quenching against revision 1 -> succeeds (revision 2)
  const webEdited = {
    ...staleBaseOnBothDevices,
    workup: {
      ...staleBaseOnBothDevices.workup,
      quenching: 'Hạ nhiệt 0°C, thêm 10 mL NH4Cl bão hòa'
    }
  };
  const resWeb = await webSync.save(webEdited, {
    base: staleBaseOnBothDevices,
    patch: { workup: { quenching: webEdited.workup.quenching } }
  });
  assert.equal(resWeb.success, true);
  assert.equal(cloudStore.get('exp-conflict-01').revision, 2);

  // Device 2 (iPhone at bench) concurrently edits the SAME field workup.quenching from stale base revision 1
  const phoneEdited = {
    ...staleBaseOnBothDevices,
    workup: {
      ...staleBaseOnBothDevices.workup,
      quenching: 'Đổ vào 15 mL nước đá và trung hòa bằng HCl 1M'
    }
  };
  const resPhone = await phoneSync.save(phoneEdited, {
    base: staleBaseOnBothDevices,
    patch: { workup: { quenching: phoneEdited.workup.quenching } }
  });

  // 1. Conflicting write MUST be blocked from silently overwriting Device 1's cloud data
  assert.equal(resPhone.success, false);
  assert.match(resPhone.error?.message || '', /Xung đột tại workup\.quenching/);
  assert.equal(
    cloudStore.get('exp-conflict-01').workup.quenching,
    'Hạ nhiệt 0°C, thêm 10 mL NH4Cl bão hòa'
  );

  // 2. Device 2's local draft MUST remain intact in draft storage & visible on screen with conflict status
  const storedPhoneDrafts = await draftsPhone.all();
  assert.equal(storedPhoneDrafts.length, 1);
  assert.equal(
    storedPhoneDrafts[0].experiment.workup.quenching,
    'Đổ vào 15 mL nước đá và trung hòa bằng HCl 1M'
  );

  const phoneExpView = phoneLatestList.find((item) => item.id === 'exp-conflict-01');
  assert.ok(phoneExpView);
  assert.equal(
    phoneExpView.workup.quenching,
    'Đổ vào 15 mL nước đá và trung hòa bằng HCl 1M'
  );
  assert.ok(phoneExpView.demoConflict.includes('workup.quenching'));
  assert.equal(getExperimentSyncStatus(phoneExpView).code, 'conflict');
  assert.equal(getExperimentSyncStatus(phoneExpView).label, 'Cần xử lý xung đột');

  // 3. Conflict comparison dialog snapshot exposes BOTH cloud and local versions before any overwrite
  const comparison = await phoneSync.conflict('exp-conflict-01');
  assert.equal(
    comparison.cloud.workup.quenching,
    'Hạ nhiệt 0°C, thêm 10 mL NH4Cl bão hòa'
  );
  assert.equal(
    comparison.local.workup.quenching,
    'Đổ vào 15 mL nước đá và trung hòa bằng HCl 1M'
  );

  // 4. Choosing 'local' explicitly commits revision 3 and clears the conflict draft
  await phoneSync.resolve(comparison, 'local');
  assert.equal(cloudStore.get('exp-conflict-01').revision, 3);
  assert.equal(
    cloudStore.get('exp-conflict-01').workup.quenching,
    'Đổ vào 15 mL nước đá và trung hòa bằng HCl 1M'
  );
  assert.equal((await draftsPhone.all()).length, 0);

  stopPhone();
});

test('Wave 2 Series Comparison & CSV Export: separates Isolated Yield / HPLC area% / Assay % w/w, keeps unmeasured cells blank, and only compares Rf with matching known eluent', () => {
  assert.equal(
    normalizeEluentKey('Hexan : EtOAc (3 : 1)'),
    normalizeEluentKey('  hexan:etoac (3:1) ')
  );

  const runA = deriveExperiment({
    id: 'run-a',
    code: 'SYN-10A',
    title: 'Khảo sát dung môi A',
    conditionLabel: 'Dung môi THF · 60°C',
    seriesId: 'SER-10',
    seriesName: 'Khảo sát dung môi Amid hóa',
    status: 'completed',
    units: { mass: 'g', mole: 'mmol' },
    stoichiometry: [
      { id: 'r1', name: 'Acid 1', type: 'reactant', mw: '150', actualMass: '0.150', purity: '100', isLimiting: true },
      { id: 's1', name: 'THF khan', type: 'solvent', actualVolume: '5' }
    ],
    targetMolecule: { name: 'Amid 2', molecularWeight: '250' },
    reactionTimer: { status: 'paused', intervals: [{ durationSeconds: 7200, temp: '60°C' }] },
    tlcTimeline: [
      {
        id: 'tlc-a1',
        eluent: 'Hexan : EtOAc (3 : 1)',
        spots: [{ label: 'SPC', rf: 0.45 }]
      }
    ],
    workup: {
      crudeMass: 0.23,
      crudeTubes: [{ id: 'ct-a', tareMass: '10.0000', grossMass: '10.2300', crudeMass: 0.23 }]
    },
    columnAndYield: {
      eppendorfYield: {
        productMass: 0.196,
        purityHplc: '98.5',
        assayMassPercent: '96.0',
        assayBasis: 'mass',
        tubes: [
          {
            id: 't1',
            tag: 'spc',
            tareMass: '1.0000',
            grossMass: '1.1960',
            productMass: 0.196
          }
        ]
      }
    },
    samples: [{ id: 's-a1', sampleCode: 'SYN10A-SPC1', label: 'SPC Run A' }],
    analytics: {
      records: [{ id: 'an-a1', kind: 'HPLC', sampleId: 'SYN10A-SPC1', found: '98,5% area' }]
    }
  });

  const runB = deriveExperiment({
    id: 'run-b',
    code: 'SYN-10B',
    title: 'Khảo sát dung môi B',
    conditionLabel: 'Dung môi DMF · 80°C',
    seriesId: 'SER-10',
    seriesName: 'Khảo sát dung môi Amid hóa',
    status: 'completed',
    units: { mass: 'g', mole: 'mmol' },
    stoichiometry: [
      { id: 'r1', name: 'Acid 1', type: 'reactant', mw: '150', actualMass: '0.150', purity: '100', isLimiting: true },
      { id: 's1', name: 'DMF', type: 'solvent', actualVolume: '5' }
    ],
    targetMolecule: { name: 'Amid 2', molecularWeight: '250' },
    reactionTimer: { status: 'paused', intervals: [{ durationSeconds: 5400, temp: '80°C' }] },
    reportProducts: [
      {
        id: 'rp-b',
        name: 'SPC',
        plates: [
          { id: 'p-b1', eluent: 'hexan:etoac (3:1)', rf: '0.44' },
          { id: 'p-b2', eluent: 'DCM : MeOH (95 : 5)', rf: '0.62' }
        ]
      }
    ],
    workup: {
      crudeMass: 0.21,
      crudeTubes: [{ id: 'ct-b', tareMass: '10.0000', grossMass: '10.2100', crudeMass: 0.21 }]
    },
    columnAndYield: {
      eppendorfYield: {
        productMass: 0.16,
        purityHplc: '0', // Legacy default '0' when HPLC was never measured!
        assayMassPercent: '',
        tubes: [
          {
            id: 't1',
            tag: 'spc',
            tareMass: '1.0000',
            grossMass: '1.1600',
            productMass: 0.16
          }
        ]
      }
    }
  });

  const runC = deriveExperiment({
    id: 'run-c',
    code: 'SYN-10C',
    title: 'Khảo sát dung môi C',
    conditionLabel: 'Dung môi MeCN · Hồi lưu',
    seriesId: 'SER-10',
    seriesName: 'Khảo sát dung môi Amid hóa',
    status: 'running',
    units: { mass: 'g', mole: 'mmol' },
    stoichiometry: [
      { id: 'r1', name: 'Acid 1', type: 'reactant', mw: '150', actualMass: '0.150', purity: '100', isLimiting: true },
      { id: 's1', name: 'MeCN', type: 'solvent', actualVolume: '5' }
    ],
    targetMolecule: { name: 'Amid 2', molecularWeight: '250' },
    tlcTimeline: [
      {
        id: 'tlc-c1',
        eluent: '', // Missing eluent -> MUST NOT be compared across runs!
        spots: [{ label: 'Vết mới', rf: 0.51 }]
      }
    ],
    workup: { crudeMass: 0 },
    columnAndYield: {
      eppendorfYield: {
        productMass: 0,
        purityHplc: '',
        tubes: [{ id: 't1', tag: 'spc', tareMass: '', grossMass: '', productMass: 0 }]
      }
    }
  });

  const rfInfoC = extractComparableRfByEluent(runC);
  assert.equal(rfInfoC.byEluent.size, 0, 'Rf without eluent must not enter comparable eluent map');
  assert.equal(rfInfoC.missingEluentSpots.length, 1);

  const matrix = buildRunComparisonMatrix([runA, runB, runC]);
  const rowByKey = new Map(matrix.rows.map((r) => [r.key, r]));

  // Rule 1: Isolated yield %, HPLC area%, Assay % w/w, and Assay-corrected yield % are strictly separate rows
  assert.ok(rowByKey.has('isolatedYieldPercent'));
  assert.ok(rowByKey.has('hplcAreaPercent'));
  assert.ok(rowByKey.has('assayMassPercent'));
  assert.ok(rowByKey.has('assayYieldPercent'));

  const [colA, colB, colC] = matrix.columns;
  assert.equal(rowByKey.get('isolatedYieldPercent').getValue(colA), '78,40000');
  assert.equal(rowByKey.get('hplcAreaPercent').getValue(colA), '98,50000');
  assert.equal(rowByKey.get('assayMassPercent').getValue(colA), '96,00000');
  assert.equal(rowByKey.get('assayYieldPercent').getValue(colA), '75,26400');

  // Rule 2: Unmeasured values remain strictly null (never fake 0)
  assert.equal(rowByKey.get('isolatedYieldPercent').getValue(colB), '64,00000');
  assert.equal(rowByKey.get('hplcAreaPercent').getValue(colB), null);
  assert.equal(rowByKey.get('assayMassPercent').getValue(colB), null);
  assert.equal(rowByKey.get('assayYieldPercent').getValue(colB), null);

  assert.equal(rowByKey.get('crudeMass').getValue(colC), null);
  assert.equal(rowByKey.get('productMass').getValue(colC), null);
  assert.equal(rowByKey.get('isolatedYieldPercent').getValue(colC), null);
  assert.equal(rowByKey.get('hplcAreaPercent').getValue(colC), null);

  // Rule 3: Rf compared only when sharing normalized known eluent
  const hexEtOAcKey = `rf:${normalizeEluentKey('Hexan : EtOAc (3 : 1)')}`;
  const dcmMeOHKey = `rf:${normalizeEluentKey('DCM : MeOH (95 : 5)')}`;
  assert.ok(rowByKey.has(hexEtOAcKey));
  assert.ok(rowByKey.has(dcmMeOHKey));
  assert.match(rowByKey.get(hexEtOAcKey).getValue(colA), /0,45000/);
  assert.match(rowByKey.get(hexEtOAcKey).getValue(colB), /0,44000/);
  assert.equal(rowByKey.get(hexEtOAcKey).getValue(colC), null);
  assert.equal(rowByKey.get(dcmMeOHKey).getValue(colA), null);
  assert.match(rowByKey.get(dcmMeOHKey).getValue(colB), /0,62000/);
  assert.match(rowByKey.get('rfWarning').getValue(colC), /Chưa ghi hệ dung môi \(1 vết\)/);

  // Verify UTF-8 BOM CSV output keeps unmeasured cells empty ("") instead of "0" or "—"
  const csv = exportRunComparisonCsv([runA, runB, runC]);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Excel');
  assert.ok(!csv.includes(',—') && !csv.includes('"—"'), 'CSV must leave unmeasured cells blank instead of placeholder dashes');
  const hplcCsvLine = csv
    .split('\r\n')
    .find((line) => line.startsWith('Độ tinh khiết HPLC (area%)'));
  assert.equal(hplcCsvLine, 'Độ tinh khiết HPLC (area%),"98,50000",,');
});

test('Wave 2 Fast Summary Cache: preserves sample lineage & analytical metadata while stripping base64 attachments', () => {
  const summary = extractExperimentSummary({
    id: 'exp-sum-2',
    code: 'SYN-12',
    title: 'Test Summary Cache Wave 2',
    samples: [
      {
        id: 'smp-1',
        sampleCode: 'SYN12-GOP1',
        label: 'Mẫu gộp F4-F7',
        originType: 'fraction_pool',
        lineage: { experimentId: 'exp-sum-2', groupId: 'g-1', fractionNumbers: [4, 5, 6, 7] },
        analysisStatus: 'analyzed',
        attachedTlc: {
          eluent: 'Hexan:EtOAc 4:1',
          rf: '0.48',
          images: { uv254: 'data:image/jpeg;base64,' + 'A'.repeat(20000) }
        }
      }
    ],
    analytics: {
      records: [
        {
          id: 'an-1',
          kind: 'HPLC',
          sampleId: 'SYN12-GOP1',
          sampleRefId: 'smp-1',
          found: '99,1% area',
          attachments: [{ id: 'f1', name: 'spectrum.pdf', data: 'data:application/pdf;base64,' + 'B'.repeat(40000) }]
        }
      ]
    }
  });

  assert.equal(summary.samples.length, 1);
  assert.equal(summary.samples[0].sampleCode, 'SYN12-GOP1');
  assert.deepEqual(summary.samples[0].lineage.fractionNumbers, [4, 5, 6, 7]);
  assert.equal(summary.samples[0].attachedTlc.eluent, 'Hexan:EtOAc 4:1');
  assert.equal(summary.samples[0].attachedTlc.rf, '0.48');
  assert.equal(summary.samples[0].attachedTlc.images, undefined);
  assert.equal(summary.analytics.records.length, 1);
  assert.equal(summary.analytics.records[0].found, '99,1% area');
  assert.deepEqual(summary.analytics.records[0].attachments, []);
});

test('Priority Fix 1: Comparison matrix & CSV always pick Rf from newest TLC plate regardless of array order and match legacy timestamp-less sorting', () => {
  const eluent = 'Hexan : EtOAc (3 : 1)';
  const elKey = `rf:${normalizeEluentKey(eluent)}`;

  const olderPlate = {
    id: 'tlc-1700000001000',
    timestamp: '2026-12-30T08:15:00.000Z',
    minute: 15,
    eluent,
    spots: [{ label: 'SPC', rf: 0.2 }]
  };
  const newerPlate = {
    id: 'tlc-1700000099000',
    timestamp: '2026-12-30T09:45:00.000Z',
    minute: 90,
    eluent,
    spots: [{ label: 'SPC', rf: 0.6 }]
  };

  // Order 1: newest plate at index 0
  const expNewestFirst = deriveExperiment({
    id: 'exp-rf-order-1',
    code: 'SYN-RF1',
    title: 'Newest at index 0',
    tlcTimeline: [newerPlate, olderPlate]
  });

  // Order 2: reversed array (newest plate at end)
  const expOldestFirst = deriveExperiment({
    id: 'exp-rf-order-2',
    code: 'SYN-RF2',
    title: 'Newest at index 1',
    tlcTimeline: [olderPlate, newerPlate]
  });

  const matrix = buildRunComparisonMatrix([expNewestFirst, expOldestFirst]);
  const rfRow = matrix.rows.find((r) => r.key === elKey);
  assert.ok(rfRow, 'Expected Rf row for Hexan : EtOAc (3 : 1)');
  assert.match(rfRow.getValue(matrix.columns[0]), /0,60000/);
  assert.doesNotMatch(rfRow.getValue(matrix.columns[0]), /0,20000/);
  assert.match(rfRow.getValue(matrix.columns[1]), /0,60000/);
  assert.doesNotMatch(rfRow.getValue(matrix.columns[1]), /0,20000/);

  const csv = exportRunComparisonCsv([expNewestFirst, expOldestFirst]);
  assert.match(csv, /0,60000/);
  assert.doesNotMatch(csv, /0,20000/);

  // Legacy plates lacking timestamp: must pick exact same top plate as TLC screen (sortReactionTlcNewestFirst)
  const legacyEarly = { id: 'legacy-a', minute: 10, eluent, spots: [{ label: 'SPC', rf: 0.2 }] };
  const legacyLate = { id: 'legacy-b', minute: 120, eluent, spots: [{ label: 'SPC', rf: 0.6 }] };

  for (const timeline of [
    [legacyLate, legacyEarly],
    [legacyEarly, legacyLate]
  ]) {
    const legacyExp = deriveExperiment({
      id: 'exp-legacy-rf',
      code: 'SYN-LEG',
      tlcTimeline: timeline
    });
    const [topOnTlcScreen] = sortReactionTlcNewestFirst(legacyExp.tlcTimeline);
    assert.equal(topOnTlcScreen.id, 'legacy-b');
    const legMatrix = buildRunComparisonMatrix([legacyExp]);
    const legRow = legMatrix.rows.find((r) => r.key === elKey);
    assert.match(legRow.getValue(legMatrix.columns[0]), /0,60000/);
  }
});

test('Priority Fix 2: Rejected save reports failure without phantom data; offline sample & HPLC saves mark pending, survive reopen, and sync once without duplicates', async () => {
  const user = { uid: 'user-fix2', email: 'lab@medchem.vn', displayName: 'Chem Lab' };
  const cloudStore = new Map();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  const baseExp = deriveExperiment({
    id: 'exp-fix2',
    code: 'SYN-20',
    title: 'Kiểm thử lưu mẫu & phổ ngoại tuyến',
    creatorId: user.uid,
    creatorEmail: user.email,
    revision: 1,
    samples: [],
    analytics: { records: [] }
  });
  cloudStore.set(baseExp.id, clone(baseExp));

  let rejectServerWrite = false;
  let isOnline = true;

  const createDriver = () => ({
    read: async (id) => clone(cloudStore.get(id) || null),
    readAll: async () => [...cloudStore.values()].map(clone),
    refresh: async () => [...cloudStore.values()].map(clone),
    subscribe: (cb) => {
      cb([...cloudStore.values()].map(clone));
      return () => {};
    },
    transaction: async (id, updater) => {
      if (rejectServerWrite) {
        throw new Error('Không có quyền sửa thí nghiệm.');
      }
      const current = clone(cloudStore.get(id) || null);
      const next = updater(current);
      cloudStore.set(id, clone(next));
      return clone(next);
    }
  });

  // Shared durable draft store (simulates IndexedDB surviving app reload)
  const durableDraftMap = new Map();
  const sharedDrafts = {
    all: async () => [...durableDraftMap.values()].map(clone),
    put: async (d) => {
      durableDraftMap.set(d.id, clone(d));
    },
    delete: async (id) => {
      durableDraftMap.delete(id);
    }
  };

  // Case A: Rejected save (e.g. draft write or server rejection) returns { success: false }
  const rejectingDrafts = {
    all: async () => [],
    put: async () => {
      throw new Error('Bộ nhớ trình duyệt bị từ chối ghi.');
    },
    delete: async () => {}
  };
  const syncRejected = createCloudSync({
    driver: createDriver(),
    drafts: rejectingDrafts,
    getUser: () => user,
    online: () => true,
    saveDebounceMs: 0
  });
  const candidateSample = createSampleRecord({ experiment: baseExp, originType: 'purified' });
  const failedRes = await syncRejected.save(
    { ...baseExp, samples: [candidateSample] },
    { base: baseExp, patch: { samples: [candidateSample] } }
  );
  assert.equal(failedRes.success, false);
  assert.match(failedRes.error?.message || '', /từ chối ghi/);
  assert.equal(cloudStore.get(baseExp.id).samples.length, 0);

  // Case A2: Server rejects transaction (e.g. unauthorized / trashed) -> returns { success: false }
  rejectServerWrite = true;
  const serverRejectDrafts = {
    all: async () => [],
    put: async () => {},
    delete: async () => {}
  };
  const syncServerRejected = createCloudSync({
    driver: createDriver(),
    drafts: serverRejectDrafts,
    getUser: () => user,
    online: () => true,
    saveDebounceMs: 0
  });
  const serverFailedRes = await syncServerRejected.save(
    { ...baseExp, samples: [candidateSample] },
    { base: baseExp, patch: { samples: [candidateSample] } }
  );
  assert.equal(serverFailedRes.success, false);
  assert.match(serverFailedRes.error?.message || '', /Không có quyền sửa/);
  assert.equal(cloudStore.get(baseExp.id).samples.length, 0);
  rejectServerWrite = false;

  // Case B: Offline sample creation + offline HPLC attach -> pending: true, survives reopen, syncs strictly once
  isOnline = false;
  const syncSession1 = createCloudSync({
    driver: createDriver(),
    drafts: sharedDrafts,
    getUser: () => user,
    online: () => isOnline,
    clientId: 'client-offline-1',
    saveDebounceMs: 0
  });

  const offlineSample = createSampleRecord({
    experiment: baseExp,
    originType: 'purified',
    label: 'Mẫu SPC ngoại tuyến'
  });
  const expWithSample = deriveExperiment({
    ...baseExp,
    samples: [offlineSample]
  });
  const sampleSave = await syncSession1.save(expWithSample, {
    base: baseExp,
    patch: { samples: [offlineSample] }
  });
  assert.equal(sampleSave.success, true);
  assert.equal(Boolean(sampleSave.pending), true, 'Offline sample save must report pending=true');

  const hplcRecord = {
    id: 'an-offline-1',
    kind: 'HPLC',
    sampleId: offlineSample.sampleCode,
    sampleRefId: offlineSample.id,
    method: 'RP-HPLC 254 nm',
    found: 'Rt 5,20 min; area 98,60%',
    observedAt: '2026-12-30T08:00:00.000Z'
  };
  const expWithSampleAndHplc = deriveExperiment({
    ...expWithSample,
    samples: expWithSample.samples.map((s) => ({ ...s, analysisStatus: 'analyzed' })),
    analytics: { records: [hplcRecord] },
    columnAndYield: {
      ...expWithSample.columnAndYield,
      eppendorfYield: {
        ...expWithSample.columnAndYield?.eppendorfYield,
        purityHplc: '98,60'
      }
    }
  });
  const hplcSave = await syncSession1.save(expWithSampleAndHplc, {
    base: expWithSample,
    patch: {
      samples: expWithSampleAndHplc.samples,
      analytics: expWithSampleAndHplc.analytics,
      columnAndYield: expWithSampleAndHplc.columnAndYield
    }
  });
  assert.equal(hplcSave.success, true);
  assert.equal(Boolean(hplcSave.pending), true, 'Offline HPLC save must report pending=true');
  assert.equal(cloudStore.get(baseExp.id).samples.length, 0, 'Cloud still untouched while offline');

  // Reopen app in a fresh session while STILL offline -> draft must still be readable and traceable!
  let reopenedView = [];
  const syncSession2 = createCloudSync({
    driver: createDriver(),
    drafts: sharedDrafts,
    getUser: () => user,
    online: () => isOnline,
    clientId: 'client-offline-2',
    saveDebounceMs: 0
  });
  const unsub2 = syncSession2.subscribe((records) => {
    reopenedView = records;
  }, user.uid);
  await syncSession2.notify();

  const offlineLoadedExp = reopenedView.find((e) => e.id === baseExp.id);
  assert.ok(offlineLoadedExp);
  assert.equal(offlineLoadedExp.demoPending, true);
  assert.equal(offlineLoadedExp.samples.length, 1);
  assert.equal(offlineLoadedExp.analytics.records.length, 1);
  assert.equal(
    traceLineageFromAnalyticalRecord(reopenedView, 'an-offline-1')?.sample?.sampleCode,
    offlineSample.sampleCode
  );

  // Reconnect network -> flush pending drafts (even calling retry twice must NOT duplicate sample or HPLC!)
  isOnline = true;
  await syncSession2.retry();
  await syncSession2.retry();

  const syncedCloudExp = cloudStore.get(baseExp.id);
  assert.equal(syncedCloudExp.samples.length, 1, 'Must create strictly 1 sample after sync');
  assert.equal(syncedCloudExp.analytics.records.length, 1, 'Must create strictly 1 HPLC record after sync');
  assert.equal(syncedCloudExp.columnAndYield.eppendorfYield.purityHplc, '98,60');
  assert.equal((await sharedDrafts.all()).length, 0);
  unsub2();
});

test('Priority Fix 3: Dedicated HPLC area% input prevents scraping Rt 5,20 min as 5,20% and enforces strict 0–100 validation', () => {
  // 1. Valid comma or dot area% when syncHplcArea is explicitly enabled
  const validComma = prepareHplcAnalyticsSync({
    kind: 'HPLC',
    syncHplcArea: true,
    hplcArea: ' 98,60 '
  });
  assert.deepEqual(validComma, {
    shouldSyncHplcArea: true,
    areaText: '98,60',
    areaValue: 98.6
  });

  const validDot = prepareHplcAnalyticsSync({
    kind: 'HPLC',
    syncHplcArea: true,
    hplcArea: '98.60'
  });
  assert.equal(validDot.shouldSyncHplcArea, true);
  assert.equal(validDot.areaValue, 98.6);

  // Boundary values 0 and 100 are valid
  assert.equal(prepareHplcAnalyticsSync({ kind: 'HPLC', syncHplcArea: true, hplcArea: '0' }).areaValue, 0);
  assert.equal(prepareHplcAnalyticsSync({ kind: 'HPLC', syncHplcArea: true, hplcArea: '100' }).areaValue, 100);

  // 2. Empty, -1, 101, or letters MUST throw when syncHplcArea is ON
  for (const badInput of ['', '   ', '-1', '101', '100,01', 'abc', '98,6%']) {
    assert.throws(
      () => prepareHplcAnalyticsSync({ kind: 'HPLC', syncHplcArea: true, hplcArea: badInput }),
      /Nhập HPLC area% hợp lệ từ 0 đến 100\./,
      `Expected input "${badInput}" to be rejected when syncHplcArea is ON`
    );
  }

  // 3. When syncHplcArea is OFF (default), invalid/blank hplcArea is ignored so spectrum description still saves
  for (const ignoredInput of ['', '-1', '101', 'abc']) {
    const res = prepareHplcAnalyticsSync({
      kind: 'HPLC',
      syncHplcArea: false,
      hplcArea: ignoredInput
    });
    assert.deepEqual(res, {
      shouldSyncHplcArea: false,
      areaText: '',
      areaValue: null
    });
  }

  // 4. End-to-end check with free-text "Rt 5,20 min; area 98,60%":
  //    - Exp 1 (sync ON, area='98,60'): keeps description verbatim and comparison table receives 98,60000 (NEVER 5,20000)
  //    - Exp 2 (sync OFF): keeps description verbatim and comparison table leaves HPLC area% blank (NEVER scrapes 5,20 from Rt!)
  const expSynced = deriveExperiment({
    id: 'exp-hplc-synced',
    code: 'SYN-HPLC1',
    columnAndYield: {
      eppendorfYield: {
        purityHplc: validComma.areaText
      }
    },
    analytics: {
      records: [
        {
          id: 'rec-1',
          kind: 'HPLC',
          sampleId: 'SYNHPLC1-SPC1',
          method: 'C18 254 nm',
          found: 'Rt 5,20 min; area 98,60%'
        }
      ]
    }
  });

  const expUnsynced = deriveExperiment({
    id: 'exp-hplc-unsynced',
    code: 'SYN-HPLC2',
    columnAndYield: {
      eppendorfYield: {
        purityHplc: ''
      }
    },
    analytics: {
      records: [
        {
          id: 'rec-2',
          kind: 'HPLC',
          sampleId: 'SYNHPLC2-THO1',
          method: 'C18 254 nm',
          found: 'Rt 5,20 min; area 98,60%'
        }
      ]
    }
  });

  const matrix = buildRunComparisonMatrix([expSynced, expUnsynced]);
  const hplcRow = matrix.rows.find((r) => r.key === 'hplcAreaPercent');
  const analyticsRow = matrix.rows.find((r) => r.key === 'analyticsSummary');

  assert.equal(hplcRow.getValue(matrix.columns[0]), '98,60000');
  assert.equal(hplcRow.getValue(matrix.columns[1]), null, 'Must never scrape 5,20 from Rt 5,20 min when sync is OFF');
  assert.match(analyticsRow.getValue(matrix.columns[0]), /Rt 5,20 min; area 98,60%/);
  assert.match(analyticsRow.getValue(matrix.columns[1]), /Rt 5,20 min; area 98,60%/);
});

