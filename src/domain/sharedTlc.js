import { asArray } from './experiment.js';
import { parseStrictDecimal, rfValue } from './chemistry.js';

export const SHARED_TLC_LANE_TYPES = Object.freeze([
  { id: 'sm', label: 'Chất đầu (SM)' },
  { id: 'reference', label: 'Chất đối chiếu (Std)' },
  { id: 'reaction', label: 'Mẻ phản ứng' },
  { id: 'sample', label: 'Mẫu lưu / Phân đoạn' },
  { id: 'cospot', label: 'Chấm chồng (Co-spot)' }
]);

export const SHARED_TLC_SPOT_ROLES = Object.freeze([
  { id: 'unspecified', label: 'Vết quan sát (chưa gán)' },
  { id: 'target', label: 'Vết chọn để so sánh / Mục tiêu' },
  { id: 'sm', label: 'Vết chất đầu còn dư' },
  { id: 'byproduct', label: 'Vết phụ / Tạp' }
]);

/**
 * Computes and validates Rf strictly from a common baseline & solvent front (> 0, 0 <= spot <= front).
 * Rejects front <= 0, negative distance, or spot > front with explicit Vietnamese messages.
 */
export function computeValidatedLaneSpotRf(distanceValue, solventFrontValue) {
  const frontParsed = parseStrictDecimal(solventFrontValue);
  if (frontParsed.state === 'empty') {
    return { rf: null, error: 'Nhập chiều dài tuyến dung môi (> 0).' };
  }
  if (frontParsed.state === 'invalid' || frontParsed.value <= 0) {
    return { rf: null, error: 'Tuyến dung môi phải lớn hơn 0 (không nhận 0 hoặc số âm).' };
  }

  const distParsed = parseStrictDecimal(distanceValue);
  if (distParsed.state === 'empty') {
    return { rf: null, error: '' };
  }
  if (distParsed.state === 'invalid' || distParsed.value < 0) {
    return { rf: null, error: 'Khoảng cách vết không hợp lệ hoặc bị âm.' };
  }
  if (distParsed.value > frontParsed.value) {
    return {
      rf: null,
      error: `Vết chạy (${distParsed.value}) không được vượt quá tuyến dung môi (${frontParsed.value}).`
    };
  }

  const computed = rfValue(distParsed.value, frontParsed.value);
  return { rf: computed, error: '' };
}

/**
 * Creates a validated multi-lane Shared TLC Plate object (`isSharedPlate: true`).
 * - Stores up to 3 image references (`uv254`, `uv365`, `reagent`) uploaded ONCE.
 * - Supports multiple lanes (SM, Reference, D1-01..D1-04, Co-spot, even multiple lanes for the same reaction!).
 * - Does NOT default every spot to product (`role` defaults to `'unspecified'`).
 * - Preserves original capture `timestamp` on subsequent edits unless `explicitTimestamp` is supplied.
 */
export function buildSharedTlcPlate({
  sharedTlcId = '',
  existingPlate = null,
  creatorId = '',
  timestamp = '',
  overrideTimestamp = false,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh',
  eluent = '',
  stainName = 'Vanillin / H2SO4',
  solventFrontMm = '50',
  distanceUnit = 'mm',
  images = {},
  lanes = [],
  generalNotes = '',
  nowIso = new Date().toISOString()
} = {}) {
  const cleanEluent = String(eluent || '').trim();
  if (!cleanEluent) {
    throw new Error('Vui lòng nhập hệ dung môi giải ly cho bản TLC chung.');
  }

  const frontCheck = parseStrictDecimal(solventFrontMm);
  if (frontCheck.state !== 'valid' || frontCheck.value <= 0) {
    throw new Error('Tuyến dung môi của bản TLC chung phải lớn hơn 0.');
  }

  const rawLanes = asArray(lanes);
  if (rawLanes.length === 0) {
    throw new Error('Bản TLC chung cần có ít nhất 1 lane chấm mẫu.');
  }

  const normalizedLanes = rawLanes.map((lane, idx) => {
    const spots = asArray(lane.spots).map((spot, sIdx) => {
      const hasDist = spot.distance != null && String(spot.distance).trim() !== '';
      let finalRf = null;
      if (hasDist) {
        const check = computeValidatedLaneSpotRf(spot.distance, solventFrontMm);
        if (check.error) {
          throw new Error(`Lane "${lane.label || idx + 1}" · Vết #${sIdx + 1}: ${check.error}`);
        }
        finalRf = check.rf;
      } else if (spot.rf != null && String(spot.rf).trim() !== '') {
        const rfP = parseStrictDecimal(spot.rf);
        if (rfP.state !== 'valid' || rfP.value < 0 || rfP.value > 1) {
          throw new Error(`Lane "${lane.label || idx + 1}" · Vết #${sIdx + 1}: Rf phải nằm trong khoảng 0–1.`);
        }
        finalRf = rfP.value;
      }

      return {
        id: spot.id || `spot-${crypto.randomUUID()}`,
        label: String(spot.label || `Vết ${sIdx + 1}`).trim(),
        role: spot.role || 'unspecified', // NEVER assume every spot is product!
        isSelectedForComparison: Boolean(spot.isSelectedForComparison),
        distance: hasDist ? String(spot.distance).trim() : '',
        rf: finalRf != null ? finalRf : ''
      };
    });

    return {
      id: lane.id || `lane-${crypto.randomUUID()}`,
      order: idx + 1,
      laneType: lane.laneType || (lane.experimentId ? 'reaction' : 'sm'),
      label: String(lane.label || `Lane ${idx + 1}`).trim(),
      experimentId: lane.unlinkedFromExperiment ? null : lane.experimentId || null,
      experimentCode: lane.experimentCode || '',
      sampleId: lane.sampleId || null,
      sampleCode: lane.sampleCode || '',
      spots,
      notes: String(lane.notes || '').trim()
    };
  });

  const participantIds = [
    ...new Set(normalizedLanes.map((l) => l.experimentId).filter(Boolean))
  ];
  if (participantIds.length === 0) {
    throw new Error('Bản TLC chung cần gắn với ít nhất 1 phản ứng.');
  }

  // Preserve original capture timestamp on edits unless user explicitly changed it!
  const resolvedTimestamp =
    existingPlate && !overrideTimestamp
      ? existingPlate.timestamp || timestamp || nowIso
      : timestamp || nowIso;

  const id = sharedTlcId || existingPlate?.sharedTlcId || existingPlate?.id || `stlc-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;

  return {
    id,
    sharedTlcId: id,
    isSharedPlate: true,
    creatorId: existingPlate?.creatorId || creatorId || null,
    timestamp: resolvedTimestamp,
    timezone: existingPlate?.timezone || timezone,
    updatedAt: nowIso,
    eluent: cleanEluent,
    stainName: String(stainName || '').trim(),
    solventFrontMm: String(solventFrontMm).trim(),
    distanceUnit,
    images: {
      uv254: images.uv254 || null,
      uv365: images.uv365 || null,
      reagent: images.reagent || null
    },
    generalNotes: String(generalNotes || '').trim(),
    participantExperimentIds: participantIds,
    lanes: normalizedLanes
  };
}

/**
 * Projects a Shared TLC Plate into a participating experiment's `tlcTimeline` record
 * so existing timeline views, reports, JSON exports, and comparison matrix read it seamlessly
 * while preserving full multi-lane awareness.
 */
export function projectSharedPlateForExperiment(sharedPlate, experiment, { currentMinute = 0 } = {}) {
  const myLanes = asArray(sharedPlate.lanes).filter((l) => l.experimentId === experiment.id);
  const existingEntry = asArray(experiment?.tlcTimeline).find(
    (p) => p.sharedTlcId === sharedPlate.sharedTlcId || p.id === sharedPlate.sharedTlcId
  );

  // Flatten this experiment's own lane spots for backward-compatible timeline card & single-run PDF report
  const flattenedMySpots = myLanes.flatMap((lane) =>
    asArray(lane.spots).map((sp) => ({
      id: sp.id,
      laneId: lane.id,
      laneLabel: lane.label,
      label: myLanes.length > 1 ? `${lane.label} · ${sp.label}` : sp.label,
      role: sp.role || 'unspecified',
      isSelectedForComparison: Boolean(sp.isSelectedForComparison),
      distMm: sp.distance || '',
      rf: sp.rf
    }))
  );

  const laneObservationText = myLanes
    .map((l) => (l.notes ? (myLanes.length > 1 ? `[${l.label}] ${l.notes}` : l.notes) : ''))
    .filter(Boolean)
    .join(' | ');

  const minuteVal =
    existingEntry?.minute != null
      ? existingEntry.minute
      : Math.floor((Number(experiment?.reactionTimer?.totalSeconds) || currentMinute * 60 || 0) / 60);

  return {
    id: sharedPlate.sharedTlcId,
    sharedTlcId: sharedPlate.sharedTlcId,
    isSharedPlate: true,
    creatorId: sharedPlate.creatorId,
    minute: minuteVal,
    timestamp: sharedPlate.timestamp,
    timezone: sharedPlate.timezone,
    updatedAt: sharedPlate.updatedAt,
    eluent: sharedPlate.eluent,
    stainName: sharedPlate.stainName,
    solventFrontMm: sharedPlate.solventFrontMm,
    distanceUnit: sharedPlate.distanceUnit || 'mm',
    images: { ...sharedPlate.images },
    generalNotes: sharedPlate.generalNotes || '',
    observations: laneObservationText || sharedPlate.generalNotes || '',
    spots: flattenedMySpots,
    lanes: structuredClone(sharedPlate.lanes),
    focusedLaneIds: myLanes.map((l) => l.id),
    participantExperimentIds: [...sharedPlate.participantExperimentIds]
  };
}

/**
 * Extracts comparable Rf for `experiment` from a Shared TLC Plate:
 * - Looks ONLY at lanes belonging to `experiment.id` (never takes SM, reference, or another reaction's lane!).
 * - If the lane has 1 spot, uses that spot's Rf.
 * - If a spot is explicitly marked `isSelectedForComparison` or `role === 'target'`, uses those designated spots.
 * - If multiple spots exist on the lane (or multiple lanes for the same reaction) with NONE marked for comparison,
 *   flags `ambiguous: true` so Comparison Matrix prompts the researcher to choose rather than guessing arbitrarily!
 */
export function resolveComparableRfFromPlateForExperiment(plate, experimentId) {
  if (!plate?.isSharedPlate || !Array.isArray(plate.lanes)) {
    return { mode: 'standard', spots: asArray(plate?.spots), ambiguous: false };
  }
  const myLanes = asArray(plate.lanes).filter(
    (l) => l.experimentId === experimentId && l.laneType !== 'cospot'
  );
  if (myLanes.length === 0) {
    return { mode: 'shared', spots: [], ambiguous: false };
  }

  const allValidSpots = myLanes.flatMap((lane) =>
    asArray(lane.spots)
      .filter((s) => s.rf !== '' && s.rf != null && Number.isFinite(Number(s.rf)))
      .map((s) => ({
        ...s,
        laneId: lane.id,
        laneLabel: lane.label
      }))
  );

  if (allValidSpots.length <= 1) {
    return { mode: 'shared', spots: allValidSpots, ambiguous: false };
  }

  const designated = allValidSpots.filter(
    (s) => s.isSelectedForComparison || s.role === 'target'
  );
  if (designated.length > 0) {
    return { mode: 'shared', spots: designated, ambiguous: false };
  }

  // Multiple spots/lanes without an explicit selection -> report ambiguity instead of picking arbitrarily!
  return {
    mode: 'shared',
    spots: [],
    ambiguous: true,
    candidateCount: allValidSpots.length
  };
}

/**
 * Reports how many active / trashed experiments are affected before replacing shared images or deleting a shared plate.
 */
export function describeSharedTlcImpact(allExperiments = [], sharedTlcId) {
  const affected = asArray(allExperiments).filter((exp) =>
    asArray(exp?.tlcTimeline).some((p) => p.sharedTlcId === sharedTlcId || p.id === sharedTlcId)
  );
  return {
    sharedTlcId,
    totalAffected: affected.length,
    activeAffected: affected.filter((e) => !e.inTrash),
    trashedAffected: affected.filter((e) => Boolean(e.inTrash)),
    codes: affected.map((e) => e.code || e.id)
  };
}

/**
 * Unlinks a single experiment (e.g. `D1-02`) from a Shared TLC Plate without deleting the shared images
 * or affecting the remaining participating experiments (`D1-01`, `D1-03`, `D1-04`).
 */
export function buildUnlinkExperimentFromSharedTlcPatches(
  allExperiments = [],
  sharedTlcId,
  unlinkExperimentId,
  nowIso = new Date().toISOString()
) {
  const patches = [];

  for (const exp of asArray(allExperiments)) {
    const timeline = asArray(exp?.tlcTimeline);
    const hasPlate = timeline.some((p) => p.sharedTlcId === sharedTlcId || p.id === sharedTlcId);
    if (!hasPlate) continue;

    if (exp.id === unlinkExperimentId) {
      patches.push({
        experimentId: exp.id,
        patch: {
          tlcTimeline: timeline.filter((p) => p.sharedTlcId !== sharedTlcId && p.id !== sharedTlcId)
        }
      });
    } else {
      const updatedTimeline = timeline.map((p) => {
        if (p.sharedTlcId !== sharedTlcId && p.id !== sharedTlcId) return p;
        const nextParticipants = asArray(p.participantExperimentIds).filter((id) => id !== unlinkExperimentId);
        const nextLanes = asArray(p.lanes).map((l) =>
          l.experimentId === unlinkExperimentId ? { ...l, unlinkedFromExperiment: true } : l
        );
        return {
          ...p,
          participantExperimentIds: nextParticipants,
          lanes: nextLanes,
          updatedAt: nowIso
        };
      });
      patches.push({
        experimentId: exp.id,
        patch: { tlcTimeline: updatedTimeline }
      });
    }
  }

  return patches;
}

/**
 * Determines whether a Shared TLC Plate's underlying image assets can be safely garbage-collected.
 * Returns `false` if ANY active OR restorable trashed experiment still references `sharedTlcId`!
 */
export function canGarbageCollectSharedTlcAssets(allExperimentsIncludingTrash = [], sharedTlcId) {
  for (const exp of asArray(allExperimentsIncludingTrash)) {
    if (!exp || exp._deleted) continue;
    const refs = asArray(exp.tlcTimeline).some(
      (p) => p.sharedTlcId === sharedTlcId || p.id === sharedTlcId
    );
    if (refs) return false;
  }
  return true;
}
