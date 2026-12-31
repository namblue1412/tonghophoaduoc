import { requireFullRecord, rebaseForm } from '../domain/protectRecords.js';
import {useLabWorkspace} from '../hooks/useLabWorkspace.js';
import React, { createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useAuth } from './AuthContext';
import {
  saveExperimentData,
  deleteExperimentData,
  permanentlyDeleteExperimentsBatch,
  loadExperimentsData,
  readExperimentById,
  isFirebaseConfigured,
  isDemoBackend,
  uploadImage,
  importDemoExperiments,
  refreshDemoData,
  retryDemoDrafts,
  syncNowCloudData,
  isDeletedRecord
} from '../services/firebase';
import { asArray, changedFields, deriveExperiment, mergePatch } from '../domain/experiment.js';
import { prepareDemoImport } from '../domain/demoImport.js';
import { localDate } from '../domain/chemistry.js';
import { emptyReagentInputs } from '../domain/display.js';
import {
  buildBulkTimerPatchForExperiment,
  canArchiveExperiment,
  createCheckpoint,
  formatLocalDateKey,
  offsetLocalDateKey,
  previewBulkTimerOperation,
  removeIdsFromDateInPlan,
  reorderManualExperimentIds,
  scheduleIdsForDateInPlan,
  syncCheckpointsWithTimer,
} from '../domain/labWorkbench.js';
import {
  buildExperimentsFromTemplate,
  createVersionedProtocolTemplate,
  readProtocolTemplates,
  writeProtocolTemplates
} from '../domain/protocolTemplates.js';
import {
  readAccountSummaryCache,
  writeAccountSummaryCache
} from '../services/summaryCache.js';
import {
  collectAllUserSamples,
  createSampleRecord,
  normalizeSampleCode,
  prepareHplcAnalyticsSync
} from '../domain/sampleLineage.js';
import {
  buildUndoGroupingPatches,
  readGroupingUndoHistory,
  writeGroupingUndoHistory
} from '../domain/projectGrouping.js';
import {
  buildScaledExperimentDraft,
  computeSampleConsumptionLedger,
  createChemicalLibraryEntry,
  previewMergeChemicalEntries,
  registerSynthesizedProductToLibrary,
} from '../domain/chemicalLibrary.js';
import {
  buildSharedTlcPlate,
  buildUnlinkExperimentFromSharedTlcPatches,
  projectSharedPlateForExperiment
} from '../domain/sharedTlc.js';

const ExperimentContext = createContext();

export const ExperimentProvider = ({ children }) => {
  const { currentUser } = useAuth();
  const [allExperiments, setAllExperiments] = useState([]);
  const allExperimentsRef = useRef([]);
  const pendingSaveIdsRef = useRef(new Map());
  const failedSaveIdsRef = useRef(new Set());
  const [savingIdsVersion, setSavingIdsVersion] = useState(0);
  const [syncError, setSyncError] = useState('');
  const [summaryCachedAt, setSummaryCachedAt] = useState(null);
  const [cloudReconciled, setCloudReconciled] = useState(false);
  const [cloudReconciledAt, setCloudReconciledAt] = useState(null);
  const [protocolTemplates, setProtocolTemplates] = useState([]);
  const workspace = useLabWorkspace(currentUser?.uid);
  const {plan:todayPlanState, library:chemicalLibrary, changeLibrary:setChemicalLibrary, changePlan:persistTodayPlan} = workspace;
  const [todayDateKey, setTodayDateKey] = useState(() => formatLocalDateKey());
  const [groupingUndoHistory, setGroupingUndoHistory] = useState([]);
  const [conflictTargetId, setConflictTargetId] = useState(null);
  const [templateModalSource, setTemplateModalSource] = useState(null);
  const [matrixModalConfig, setMatrixModalConfig] = useState(null);
  const [sharedTlcModalConfig, setSharedTlcModalConfig] = useState(null);
  const [organizerModalConfig, setOrganizerModalConfig] = useState(null);
  const [chemLibraryModalOpen, setChemLibraryModalOpen] = useState(false);
  const [scaleModalSourceId, setScaleModalSourceId] = useState(null);

  const beginSave = (id) => {
    pendingSaveIdsRef.current.set(id, (pendingSaveIdsRef.current.get(id) || 0) + 1);
    setSavingIdsVersion((v) => v + 1);
    setIsSyncing(true);
    setSyncError('');
  };
  const endSave = (id) => {
    const count = (pendingSaveIdsRef.current.get(id) || 1) - 1;
    if (count > 0) pendingSaveIdsRef.current.set(id, count);
    else pendingSaveIdsRef.current.delete(id);
    setSavingIdsVersion((v) => v + 1);
    setIsSyncing(pendingSaveIdsRef.current.size > 0);
    if (!pendingSaveIdsRef.current.size) void refreshDemoData();
  };
  const requireSuccess = (result) => {
    if (!result?.success) throw result?.error || new Error('Không lưu được dữ liệu thí nghiệm.');
    if (!result.pending) setLastSaved(new Date());
    return result;
  };
  const [activeExperimentId, setActiveExperimentId] = useState(null);
  const [syncMode, setSyncMode] = useState('firebase');
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const [legacyOwners, setLegacyOwners] = useState([]);
  const [dataLoadState, setDataLoadState] = useState('loading');
  const [dataLoadError, setDataLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  // Initialize account protocol templates & fast <1s summary cache, then reconcile live Firebase Cloud
  useEffect(() => {
    allExperimentsRef.current = [];
    setAllExperiments([]);
    setActiveExperimentId(null);
    setSyncError('');
    setLastSaved(null);
    setLegacyOwners([]);
    setSummaryCachedAt(null);
    setCloudReconciled(false);
    setCloudReconciledAt(null);
    setConflictTargetId(null);
    setTemplateModalSource(null);
    setMatrixModalConfig(null);
    setSharedTlcModalConfig(null);
    setOrganizerModalConfig(null);
    setChemLibraryModalOpen(false);
    setScaleModalSourceId(null);
    setDataLoadState('loading');
    setDataLoadError('');
    pendingSaveIdsRef.current.clear();
    failedSaveIdsRef.current.clear();
    setSavingIdsVersion((v) => v + 1);
    setIsSyncing(false);

    if (!currentUser?.uid) {
      setProtocolTemplates([]);
      setGroupingUndoHistory([]);
      return;
    }

    setProtocolTemplates(readProtocolTemplates(currentUser.uid));
    setGroupingUndoHistory(readGroupingUndoHistory(currentUser.uid));
    setTodayDateKey(formatLocalDateKey());

    // Fast path (< 10ms): hydrate lightweight account summary cache immediately before cloud responds
    const cachedSummary = readAccountSummaryCache(currentUser.uid);
    if (cachedSummary && cachedSummary.items.length > 0) {
      const sortedCached = [...cachedSummary.items].sort(
        (a, b) => new Date(b.updatedAt || b.date || 0) - new Date(a.updatedAt || a.date || 0)
      );
      allExperimentsRef.current = sortedCached;
      setAllExperiments(sortedCached);
      setSummaryCachedAt(cachedSummary.cachedAt);
      setDataLoadState('ready');
    }

    const isCloud = isFirebaseConfigured();
    setSyncMode(isCloud ? 'firebase' : 'local');

    let receivedCloud = false, cancelled = false;
    const unsubscribe = loadExperimentsData((loadedData, mode, details) => {
      if (cancelled) return;
      const isAuthoritativeCloud = details?.cloudLoaded !== false;
      if (isAuthoritativeCloud) {
        receivedCloud = true;
        setCloudReconciled(true);
        const now = new Date();
        setCloudReconciledAt(now);
        setDataLoadState('ready');
        setDataLoadError('');
      }
      setLegacyOwners(details?.legacyOwners || []);
      setSyncMode(mode);
      const incoming = (loadedData || []).filter((item) => !isDeletedRecord(item) && item.creatorId === currentUser.uid).map(deriveExperiment);

      // If cloud has not responded yet and incoming only contains partial pending drafts, merge drafts over cached summary!
      const currentMem = allExperimentsRef.current || [];
      const mergedMap = new Map();

      if (!isAuthoritativeCloud && currentMem.some((item) => item?._summaryOnly)) {
        for (const cachedItem of currentMem) {
          if (cachedItem && cachedItem.id && cachedItem.creatorId === currentUser.uid) {
            mergedMap.set(cachedItem.id, cachedItem);
          }
        }
      }

      for (const item of incoming) {
        if (item && item.id) mergedMap.set(item.id, item);
      }
      for (const memItem of currentMem) {
        if (memItem?._summaryOnly) continue;
        if (isDeletedRecord(memItem) || memItem.creatorId !== currentUser.uid) continue;
        if (!pendingSaveIdsRef.current.has(memItem.id)) continue;
        const incItem = mergedMap.get(memItem.id);
        if (!incItem && !memItem.revision) mergedMap.set(memItem.id, memItem);
        else if (incItem && !incItem.inTrash && !incItem.demoConflict && (memItem.revision || 0) > (incItem.revision || 0)) mergedMap.set(memItem.id, memItem);
      }

      const finalData = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.updatedAt || b.date || 0) - new Date(a.updatedAt || a.date || 0)
      );
      allExperimentsRef.current = finalData;
      setAllExperiments(finalData);

      if (isAuthoritativeCloud) {
        const written = writeAccountSummaryCache(currentUser.uid, finalData);
        if (written?.cachedAt) setSummaryCachedAt(written.cachedAt);
      }
    }, currentUser.uid, (error) => {
      if (cancelled) return;
      if (receivedCloud || allExperimentsRef.current.length > 0) setSyncError(error.message);
      else { setDataLoadState('error'); setDataLoadError(error.message); }
    });

    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [currentUser?.uid, JSON.stringify(currentUser?.legacyOwnerIds || []), loadAttempt]);

  // Strict Per-User Data Isolation: All experiments belonging to currentUser
  const userExperiments = useMemo(() => {
    if (!currentUser) return [];

    return allExperiments.filter((exp) =>
      !isDeletedRecord(exp) && exp.creatorId === currentUser.uid
    );
  }, [allExperiments, currentUser]);

  // Active experiments (not in Trash)
  const experiments = useMemo(() => {
    return userExperiments.filter((exp) => !exp.inTrash);
  }, [userExperiments]);

  // Trashed experiments (in Trash bin)
  const trashedExperiments = useMemo(() => {
    return userExperiments
      .filter((exp) => Boolean(exp.inTrash))
      .sort((a, b) => new Date(b.trashedAt || b.updatedAt || 0) - new Date(a.trashedAt || a.updatedAt || 0));
  }, [userExperiments]);

  // Keep activeExperimentId valid within user's experiments (including when inspecting a trashed experiment)
  useEffect(() => {
    if (userExperiments.length > 0) {
      setActiveExperimentId((prev) => {
        if (prev && userExperiments.some((e) => e.id === prev)) return prev;
        return experiments.length > 0 ? experiments[0].id : null;
      });
    } else {
      setActiveExperimentId(null);
    }
  }, [userExperiments, experiments]);

  const activeExperiment =
    userExperiments.find((e) => e.id === activeExperimentId) ||
    (experiments.length > 0 ? experiments[0] : null);

  // If the user selects an experiment while only its lightweight cached summary is loaded,
  // hydrate its single full record immediately on demand so images & details arrive fast.
  const hydrateFullExperiment = useCallback(async (id) => {
    if (!id || !currentUser?.uid) return null;
    const existing = allExperimentsRef.current.find((e) => e.id === id);
    if (existing && !existing._summaryOnly) return existing;
    try {
      const fullRecord = await readExperimentById(id);
      const latest = allExperimentsRef.current.find(e => e.id === id);
      if (!latest || latest.creatorId !== currentUser.uid || !latest._summaryOnly) return latest;
      if (!fullRecord || fullRecord.creatorId !== latest.creatorId || (fullRecord.revision || 0) < (latest.revision || 0)) return latest;
      const nextList = allExperimentsRef.current.map((item) => (item.id === id ? fullRecord : item));
      allExperimentsRef.current = nextList;
      setAllExperiments(nextList);
      return fullRecord;
    } catch {
      return existing || null;
    }
  }, [currentUser?.uid]);

  useEffect(() => {
    if (activeExperiment?._summaryOnly && activeExperiment?.id) {
      void hydrateFullExperiment(activeExperiment.id);
    }
  }, [activeExperiment?.id, activeExperiment?._summaryOnly, hydrateFullExperiment]);

  // Explicit bi-directional cloud sync: push pending drafts & pull latest cloud records
  const syncNow = async () => {
    if (!currentUser?.uid) return { success: false };
    setIsSyncing(true);
    setSyncError('');
    try {
      await syncNowCloudData();
      const stillConflicted = (allExperimentsRef.current || []).find((e) => e.demoConflict);
      const stillPending = (allExperimentsRef.current || []).some((e) => e.demoPending);
      if (stillConflicted) {
        setSyncError(stillConflicted.demoConflict);
        return { success: false, error: new Error(stillConflicted.demoConflict) };
      }
      if (!stillPending) setLastSaved(new Date());
      return { success: true, pending: stillPending };
    } catch (err) {
      setSyncError(err.message || 'Không đồng bộ được với đám mây.');
      return { success: false, error: err };
    } finally {
      setIsSyncing(pendingSaveIdsRef.current.size > 0);
    }
  };

  // Automatically flush pending drafts when tab returns to foreground
  useEffect(() => {
    if (!currentUser?.uid || typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void retryDemoDrafts().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [currentUser?.uid]);

  // Save/Update experiment continuously on user interaction directly to Firebase Cloud
  const updateExperiment = async (id, updatedFields, {formBase, allowedDeletes = []} = {}) => {
    if (!id) return;
    const hasFieldUpdates = updatedFields && Object.keys(updatedFields).length > 0;
    if (!hasFieldUpdates) {
      return await syncNow();
    }
    setIsSyncing(true);
    beginSave(id);

    const baseList = allExperimentsRef.current.length > 0 ? allExperimentsRef.current : allExperiments;
    let target = baseList.find((e) => e.id === id);
    try {
      requireFullRecord(target);
      if (formBase) {
        const changes = rebaseForm(formBase, target, updatedFields, allowedDeletes);
        const rebased = mergePatch(target, changes);
        updatedFields = Object.fromEntries(Object.keys(changes).map(key => [key, rebased[key]]));
      } else if ('tlcTimeline' in updatedFields) {
        rebaseForm(target, target, updatedFields, allowedDeletes);
      }
    } catch (error) {
      endSave(id);
      setSyncError(error.message);
      return {success:false, error};
    }

    if (target.creatorId !== currentUser?.uid || target.inTrash) {
      endSave(id);
      setSyncError('Không được chỉnh sửa bản trong thùng rác hoặc của người khác.');
      return { success: false };
    }

    // Automatically keep reaction-clock checkpoints synchronized when reactionTimer changes
    let effectiveUpdates = updatedFields;
    if (updatedFields.reactionTimer && !updatedFields.checkpoints && Array.isArray(target.checkpoints) && target.checkpoints.length > 0) {
      effectiveUpdates = {
        ...updatedFields,
        checkpoints: syncCheckpointsWithTimer(target.checkpoints, updatedFields.reactionTimer)
      };
    }

    const patch = changedFields(target, { ...target, ...effectiveUpdates }) || {};
    if (Object.keys(patch).length === 0) {
      endSave(id);
      if (target.demoPending || target.demoConflict) return await syncNow();
      return { success: true, mode: syncMode, data: target };
    }
    const merged = deriveExperiment({
      ...mergePatch(target, patch),
      revision: (target.revision || 0) + 1,
      updatedAt: new Date().toISOString()
    });

    const currentBaseList = allExperimentsRef.current.length > 0 ? allExperimentsRef.current : baseList;
    const nextList = currentBaseList.map((e) => (e.id === id ? merged : e));
    allExperimentsRef.current = nextList;
    setAllExperiments(nextList);

    try {
      const result = requireSuccess(await saveExperimentData(merged, { base: target, patch, user: currentUser, allowedDeletes }));
      failedSaveIdsRef.current.delete(id);
      if (currentUser?.uid && !nextList.some((item) => item?._summaryOnly)) {
        writeAccountSummaryCache(currentUser.uid, allExperimentsRef.current);
      }

      // P1 #19: If stoichiometry updated actualMass on rows linked to an upstream synthesized sample, update remainingAmount ledger idempotently!
      if (updatedFields.stoichiometry && Array.isArray(merged.stoichiometry)) {
        const linkedRows = merged.stoichiometry.filter((r) => r?.sourceSampleRef?.experimentId && r?.sourceSampleRef?.sampleId);
        for (const row of linkedRows) {
          const upstreamExp = allExperimentsRef.current.find((e) => e.id === row.sourceSampleRef.experimentId);
          const upstreamSample = upstreamExp && asArray(upstreamExp.samples).find((s) => s.id === row.sourceSampleRef.sampleId);
          if (upstreamExp && upstreamSample && upstreamExp.id !== id && !upstreamExp.inTrash) {
            const ledgerRes = computeSampleConsumptionLedger(upstreamSample, {
              consumerExperimentId: id,
              consumerExperimentCode: merged.code || '',
              consumerRowId: row.id,
              actualMass: row.actualMass,
              actualMassUnit: merged.units?.mass || 'g'
            });
            if (ledgerRes.updatedSample.remainingAmount !== upstreamSample.remainingAmount ||
                ledgerRes.updatedSample.totalConsumedAmount !== upstreamSample.totalConsumedAmount) {
              const nextUpstreamSamples = asArray(upstreamExp.samples).map((s) =>
                s.id === upstreamSample.id ? ledgerRes.updatedSample : s
              );
              void updateExperiment(upstreamExp.id, { samples: nextUpstreamSamples });
            }
          }
        }
      }

      return result;
    } catch (err) {
      failedSaveIdsRef.current.add(id);
      // If the save failed outright without persisting a local draft/conflict snapshot, roll back optimistic memory state
      const afterItem = (allExperimentsRef.current || []).find((e) => e.id === id);
      if (afterItem && !afterItem.demoPending && !afterItem.demoConflict && afterItem === merged) {
        const rolledBack = (allExperimentsRef.current || []).map((e) => (e.id === id ? target : e));
        allExperimentsRef.current = rolledBack;
        setAllExperiments(rolledBack);
      }
      console.error('Failed to save experiment:', err);
      setSyncError(err.message);
      return { success: false, error: err };
    } finally {
      endSave(id);
    }
  };

  // Create new experiment strictly tagged to currentUser
  const createNewExperiment = async (customMeta = {}) => {
    const newId = `EXP-${crypto.randomUUID()}`;
    let newExperiment = {
      id: newId,
      code: customMeta.code || `SYN-${experiments.length + 1}`,
      title: customMeta.title || 'Thí nghiệm tổng hợp mới',
      researcher: currentUser?.displayName || customMeta.researcher || 'Nghiên cứu viên',
      labRoom: customMeta.labRoom || 'Phòng Thí Nghiệm Hóa Dược',
      creatorId: currentUser?.uid || null,
      creatorEmail: currentUser?.email || null,
      creatorName: currentUser?.displayName || currentUser?.email || 'Nghiên cứu viên',
      projectName: customMeta.projectName || '',
      ...(customMeta.seriesId ? { seriesId: customMeta.seriesId, seriesName: customMeta.seriesName || '' } : {}),
      ...(customMeta.conditionLabel ? { conditionLabel: customMeta.conditionLabel } : {}),
      pinned: Boolean(customMeta.pinned),
      nextAction: customMeta.nextAction || '',
      checkpoints: [],
      quickNotes: [],
      samples: [],
      date: localDate(),
      status: 'draft',
      // Configurable units: 'g' / 'mol' or 'mg' / 'mmol'
      units: {
        mass: customMeta.massUnit || 'g', // 'g' | 'mg'
        mole: customMeta.moleUnit || 'mol', // 'mol' | 'mmol'
      },
      targetMolecule: {
        name: customMeta.targetName || 'Sản phẩm mục tiêu',
        molecularFormula: '',
        molecularWeight: '',
        smiles: '',
        appearance: ''
      },
      // Equipment / Glassware Preparation Checklist
      equipment: [
        { id: `eq-${Date.now()}-1`, name: 'Bình cầu 2 cổ 100 mL', quantity: 1, checked: false, notes: 'Sấy khô 110°C' },
        { id: `eq-${Date.now()}-2`, name: 'Sinh hàn hồi lưu', quantity: 1, checked: false, notes: 'Nối ống nước làm mát' },
        { id: `eq-${Date.now()}-3`, name: 'Cá từ khuấy', quantity: 1, checked: false, notes: 'Teflon sạch' },
        { id: `eq-${Date.now()}-4`, name: 'Bếp khuấy từ gia nhiệt', quantity: 1, checked: false, notes: 'Kiểm tra tốc độ khuấy' },
        { id: `eq-${Date.now()}-5`, name: 'Ống đong 50 mL', quantity: 1, checked: false, notes: 'Đong dung môi' },
        { id: `eq-${Date.now()}-6`, name: 'Phễu chiết 125 mL', quantity: 1, checked: false, notes: 'Chuẩn bị cho bước chiết' },
        { id: `eq-${Date.now()}-7`, name: 'Cốc Becher 100 mL', quantity: 2, checked: false, notes: 'Đựng pha hữu cơ/nước' }
      ],
      // Realistic Multi-Reagent Starting Template: SM + Reagent + Catalyst + Base/Acid + Solvent
      stoichiometry: [
        {
          id: `reagent-${Date.now()}-1`,
          type: 'starting_material',
          name: 'Chất tham gia 1',
          formula: '',
          mw: '',
          purity: '100',
          density: '',
          isLimiting: true,
          theoMass: '',
          actualMass: '',
          actualVolume: '',
          moles: 0,
          eq: 0,
          molarRatio: 0,
          notes: ''
        },
        {
          id: `reagent-${Date.now()}-2`,
          type: 'reagent',
          name: 'Thuốc thử 2',
          formula: '',
          mw: '',
          purity: '100',
          density: '',
          isLimiting: false,
          theoMass: '',
          actualMass: '',
          actualVolume: '',
          moles: 0,
          eq: 0,
          molarRatio: 0,
          notes: ''
        },
        {
          id: `reagent-${Date.now()}-3`,
          type: 'catalyst',
          name: 'Xúc tác 3',
          formula: '',
          mw: '',
          purity: '100',
          density: '',
          isLimiting: false,
          theoMass: '',
          actualMass: '',
          actualVolume: '',
          moles: 0,
          eq: 0,
          molarRatio: 0,
          notes: ''
        },
        {
          id: `reagent-${Date.now()}-4`,
          type: 'base_acid',
          name: 'Dung dịch HCl 10%',
          formula: '',
          mw: '36.46',
          concUnit: 'C%',
          concentrationBasis: 'w/w',
          nFactor: '1',
          purity: '100',
          concentrationPercent: '10',
          density: '',
          isLimiting: false,
          theoMass: '',
          actualMass: '',
          actualVolume: '',
          moles: 0,
          eq: 0,
          molarRatio: 0,
          notes: ''
        },
        {
          id: `reagent-${Date.now()}-5`,
          type: 'solvent',
          name: 'Dichloromethane (DCM)',
          formula: '',
          mw: '84.93',
          purity: '100',
          density: '',
          isLimiting: false,
          theoMass: '',
          actualMass: '',
          actualVolume: '',
          moles: 0,
          eq: 0,
          molarRatio: 0,
          notes: ''
        }
      ].map(emptyReagentInputs),
      reactionTimer: {
        status: 'idle',
        totalSeconds: 0,
        lastStartTime: null,
        temperature: 'Khuấy nhiệt độ phòng (RT)',
        intervals: []
      },
      tlcTimeline: [],
      workup: {
        quenching: '',
        extractionSolvent: '',
        washing: '',
        dryingAgent: 'Na2SO4 khan',
        rotavaporTemp: '40°C',
        rotavaporPressure: '',
        residueAppearance: '',
        crudeTubes: [
          { id: 'crude-tube-1', label: 'Ống 1', tareMass: '', grossMass: '', crudeMass: 0 }
        ],
        crudeTareMass: '',
        crudeGrossMass: '',
        crudeMass: 0,
        workupNotes: ''
      },
      columnAndYield: {
        columnParams: {
          silicaMass: '30',
          columnSize: '2.0 cm x 30 cm',
          eluentMode: 'gradient', // 'isocratic' | 'gradient'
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
          tubes: [
            { id: 'tube-1', label: 'Ống 1', tareMass: '', grossMass: '', productMass: 0 }
          ],
          tubeTareMass: '',
          tubeGrossMass: '',
          productMass: 0,
          targetMW: '',
          theoreticalYield: 0,
          yieldPercent: 0,
          purityHplc: '',
          hplcConfirmed: false,
          meltingPoint: '',
          productAppearance: '',
          fractionTlcImages: []
        }
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    newExperiment = deriveExperiment(newExperiment);
    beginSave(newId);
    const nextCreatedList = [newExperiment, ...allExperimentsRef.current];
    allExperimentsRef.current = nextCreatedList;
    setAllExperiments(nextCreatedList);
    if (currentUser?.uid) writeAccountSummaryCache(currentUser.uid, nextCreatedList);
    setActiveExperimentId(newId);
    try {
      const result = requireSuccess(await saveExperimentData(newExperiment, { user: currentUser }));
      return result.data;
    } catch (error) {
      setSyncError(error.message);
      throw error;
    } finally {
      endSave(newId);
    }
    return newExperiment;
  };

  // Move experiment to Trash (soft delete so user can inspect or restore if accidentally deleted)
  const moveToTrash = async (id) => {
    if (!id) return;
    setIsSyncing(true);
    beginSave(id);

    const baseList = allExperimentsRef.current.length > 0 ? allExperimentsRef.current : allExperiments;
    const target = baseList.find((e) => e.id === id);
    if (!target || target._summaryOnly) {
      if (target) setSyncError("Hãy chờ tải đầy đủ hồ sơ trước khi chỉnh sửa.");
      endSave(id);
      return;
    }

    const nowIso = new Date().toISOString();
    const trashedExp = {
      ...target,
      inTrash: true,
      trashedAt: nowIso,
      updatedAt: nowIso
    };

    const nextList = baseList.map((e) => (e.id === id ? trashedExp : e));
    allExperimentsRef.current = nextList;
    setAllExperiments(nextList);

    if (activeExperimentId === id) {
      const remainingActive = experiments.filter((e) => e.id !== id);
      setActiveExperimentId(remainingActive.length > 0 ? remainingActive[0].id : null);
    }

    try {
      requireSuccess(await saveExperimentData(trashedExp, { base: target, patch: { inTrash: true, trashedAt: nowIso }, kind: 'trash', user: currentUser }));
    } catch (error) {
      setSyncError(error.message);
    } finally {
      endSave(id);
    }
  };

  // Restore experiment from Trash back to active list
  const restoreExperiment = async (id) => {
    if (!id) return;
    setIsSyncing(true);
    beginSave(id);

    const baseList = allExperimentsRef.current.length > 0 ? allExperimentsRef.current : allExperiments;
    const target = baseList.find((e) => e.id === id);
    if (!target || target._summaryOnly) {
      if (target) setSyncError("Hãy chờ tải đầy đủ hồ sơ trước khi chỉnh sửa.");
      endSave(id);
      return;
    }

    const nowIso = new Date().toISOString();
    const restoredExp = {
      ...target,
      inTrash: false,
      trashedAt: null,
      updatedAt: nowIso
    };

    const nextList = baseList.map((e) => (e.id === id ? restoredExp : e));
    allExperimentsRef.current = nextList;
    setAllExperiments(nextList);

    try {
      requireSuccess(await saveExperimentData(restoredExp, { base: target, patch: { inTrash: false, trashedAt: null }, kind: 'restore', user: currentUser }));
    } catch (error) {
      setSyncError(error.message);
    } finally {
      endSave(id);
    }
  };

  // Permanently delete a single experiment from Firebase Realtime Database
  const permanentlyDeleteExperiment = async (id) => {
    if (!id) return;
    beginSave(id);

    try {
      requireSuccess(await deleteExperimentData(id));
    } catch (error) {
      setSyncError(error.message);
    } finally {
      endSave(id);
    }
  };

  // Empty Trash: permanently delete all trashed experiments of currentUser from Firebase Realtime Database
  const emptyTrash = async () => {
    const trashedIds = trashedExperiments.map((e) => e.id).filter(Boolean);
    if (trashedIds.length === 0) return;

    trashedIds.forEach(beginSave);
    try {
      requireSuccess(await permanentlyDeleteExperimentsBatch(trashedIds));
    } catch (error) {
      setSyncError(error.message);
    } finally {
      trashedIds.forEach(endSave);
    }
  };

  // Default deleteExperiment moves to Trash so user is protected from accidental deletion
  const deleteExperiment = moveToTrash;

  // Save an experiment as a versioned protocol template (v1, v2...)
  const saveAsProtocolTemplate = ({ experimentId, name, familyId = null, changeNote = '' }) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để lưu mẫu quy trình.');
    const sourceExp =
      allExperimentsRef.current.find((e) => e.id === experimentId) ||
      experiments.find((e) => e.id === experimentId);
    if (!sourceExp) throw new Error('Không tìm thấy phản ứng nguồn.');
    const { template, templates } = createVersionedProtocolTemplate({
      experiment: sourceExp,
      existingTemplates: protocolTemplates,
      name,
      familyId,
      changeNote
    });
    setProtocolTemplates(templates);
    writeProtocolTemplates(currentUser.uid, templates);
    return template;
  };

  const deleteProtocolTemplate = (templateId) => {
    if (!currentUser?.uid) return;
    const next = protocolTemplates.filter((t) => t.id !== templateId);
    setProtocolTemplates(next);
    writeProtocolTemplates(currentUser.uid, next);
  };

  // Create 1 controlled run or a parallel A/B/C condition series from a template or existing experiment
  const createRunsFromTemplate = async (templateOptions = {}) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để tạo phản ứng.');
    let source = templateOptions.source;
    if (source?._summaryOnly && source?.id) {
      source = (await hydrateFullExperiment(source.id)) || source;
    }

    const runs = buildExperimentsFromTemplate({
      ...templateOptions,
      source,
      user: currentUser
    });

    runs.forEach((r) => beginSave(r.id));
    const nextList = [...runs, ...allExperimentsRef.current];
    allExperimentsRef.current = nextList;
    setAllExperiments(nextList);
    writeAccountSummaryCache(currentUser.uid, nextList);
    if (runs.length === 1) {
      setActiveExperimentId(runs[0].id);
    }

    const savedRuns = [];
    try {
      for (const run of runs) {
        const res = requireSuccess(await saveExperimentData(run, { user: currentUser }));
        savedRuns.push(res.data || run);
      }
      return savedRuns;
    } catch (error) {
      setSyncError(error.message);
      throw error;
    } finally {
      runs.forEach((r) => endSave(r.id));
    }
  };

  // Open controlled template modal (or duplicate safely without leaking old measured weights)
  const openTemplateBuilder = async (idOrSource = null) => {
    if (!idOrSource) {
      setTemplateModalSource({ mode: 'library', experiment: null });
      return;
    }
    const found =
      typeof idOrSource === 'string'
        ? experiments.find((e) => e.id === idOrSource) ||
          allExperimentsRef.current.find((e) => e.id === idOrSource)
        : idOrSource;
    if (!found) return;
    const full = found._summaryOnly ? (await hydrateFullExperiment(found.id)) || found : found;
    setTemplateModalSource({ mode: 'experiment', experiment: full });
  };

  // Safe direct duplicate fallback (strictly blanks actualMass, actualVolume, density, notes & defaults purity=100%)
  const duplicateExperiment = async (id, options = {}) => {
    if (!options.direct) {
      await openTemplateBuilder(id);
      return;
    }
    let original =
      experiments.find((e) => e.id === id) ||
      allExperimentsRef.current.find((e) => e.id === id) ||
      allExperiments.find((e) => e.id === id);
    if (!original) return;
    if (original._summaryOnly) {
      original = (await hydrateFullExperiment(id)) || original;
    }
    return await createRunsFromTemplate({
      source: original,
      baseCode: `${original.code}-MỚI`,
      baseTitle: `${original.title} (Lần chạy mới)`,
      projectName: original.projectName || '',
      seriesId: original.seriesId || '',
      seriesName: original.seriesName || ''
    });
  };

  // Workbench quick mutations: Pin, Checkpoints, Next Action, Quick Observation
  const togglePinExperiment = async (id) => {
    const target = allExperimentsRef.current.find((e) => e.id === id);
    if (!target || target.inTrash) return;
    return await updateExperiment(id, { pinned: !target.pinned });
  };

  const addExperimentCheckpoint = async (id, checkpointOptions = {}) => {
    let target = allExperimentsRef.current.find((e) => e.id === id);
    if (!target || target.inTrash) return null;
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(id)) || target;
    }
    const newChk = createCheckpoint({
      ...checkpointOptions,
      reactionTimer: target.reactionTimer
    });
    await updateExperiment(id, {
      checkpoints: [...asArray(target.checkpoints), newChk]
    });
    return newChk;
  };

  const completeExperimentCheckpoint = async (id, checkpointId) => {
    const target = allExperimentsRef.current.find((e) => e.id === id);
    if (!target || target.inTrash) return;
    const nowIso = new Date().toISOString();
    const updated = asArray(target.checkpoints).map((chk) =>
      chk.id === checkpointId ? { ...chk, completedAt: nowIso } : chk
    );
    return await updateExperiment(id, { checkpoints: updated });
  };

  const removeExperimentCheckpoint = async (id, checkpointId) => {
    const target = allExperimentsRef.current.find((e) => e.id === id);
    if (!target || target.inTrash) return;
    const updated = asArray(target.checkpoints).filter((chk) => chk.id !== checkpointId);
    return await updateExperiment(id, { checkpoints: updated });
  };

  const saveQuickBenchUpdate = async (id, { observationText = '', nextAction } = {}) => {
    let target = allExperimentsRef.current.find((e) => e.id === id);
    if (!target || target.inTrash) return;
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(id)) || target;
    }
    const patch = {};
    if (nextAction !== undefined) {
      patch.nextAction = String(nextAction).trim();
    }
    const cleanNote = String(observationText || '').trim();
    if (cleanNote) {
      const entry = {
        id: `qnote-${crypto.randomUUID()}`,
        text: cleanNote,
        createdAt: new Date().toISOString()
      };
      patch.quickNotes = [entry, ...asArray(target.quickNotes)];
    }
    if (Object.keys(patch).length === 0) return { success: true };
    return await updateExperiment(id, patch);
  };

  const savingIdsSet = useMemo(
    () => new Set(pendingSaveIdsRef.current.keys()),
    [savingIdsVersion]
  );

  const failedSaveIdsSet = useMemo(
    () => new Set(failedSaveIdsRef.current.values()),
    [savingIdsVersion]
  );

  // ============================================================================
  // MEDCHEM ELN 3.0: LOCAL-DATE TODAY PLAN, SORT ORDER, ARCHIVE & BULK ACTIONS
  // ============================================================================
  useEffect(() => {
    const refreshLocalDay = () => {
      const currentKey = formatLocalDateKey();
      setTodayDateKey((prev) => (prev === currentKey ? prev : currentKey));
    };
    const timer = setInterval(refreshLocalDay, 30000);
    const onVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') refreshLocalDay();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', refreshLocalDay);
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      clearInterval(timer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', refreshLocalDay);
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, []);

  const addExperimentsToToday = useCallback(
    (ids = []) => {
      const list = asArray(ids).filter(Boolean);
      if (!list.length) return;
      const dateKey = formatLocalDateKey();
      persistTodayPlan((prev) => scheduleIdsForDateInPlan(prev, list, dateKey));
    },
    [persistTodayPlan]
  );

  const removeExperimentsFromToday = useCallback(
    (ids = []) => {
      const list = asArray(ids).filter(Boolean);
      if (!list.length) return;
      const dateKey = formatLocalDateKey();
      // Removing from Today NEVER stops timer, NEVER unpins, NEVER deletes!
      persistTodayPlan((prev) => removeIdsFromDateInPlan(prev, list, dateKey));
    },
    [persistTodayPlan]
  );

  const scheduleExperimentsForDate = useCallback(
    async (ids = [], targetDateKey, { removeFromToday = true } = {}) => {
      const list = [...new Set(asArray(ids).filter(Boolean))];
      if (!list.length || !targetDateKey) return;
      const currentKey = formatLocalDateKey();
      persistTodayPlan((prev) =>
        scheduleIdsForDateInPlan(prev, list, targetDateKey, {
          removeFromDateKey: removeFromToday ? currentKey : null
        })
      );
      for (const id of list) {
        const exp = allExperimentsRef.current.find((e) => e.id === id);
        if (exp && !exp.inTrash && exp.creatorId === currentUser?.uid) {
          await updateExperiment(id, { plannedDate: targetDateKey });
        }
      }
    },
    [persistTodayPlan, currentUser?.uid]
  );

  const moveExperimentsToTomorrow = useCallback(
    async (ids = []) => {
      const tomorrowKey = offsetLocalDateKey(formatLocalDateKey(), 1);
      await scheduleExperimentsForDate(ids, tomorrowKey, { removeFromToday: true });
    },
    [scheduleExperimentsForDate]
  );

  const setWorkbenchSortMode = useCallback(
    (sortMode, scope = 'today') => {
      persistTodayPlan((prev) => ({
        ...prev,
        ...(scope === 'pinned' ? { pinnedSortMode: sortMode } : { sortMode })
      }));
    },
    [persistTodayPlan]
  );

  const reorderManualWorkbenchItem = useCallback(
    (visibleIds, targetId, action, scope = 'today') => {
      persistTodayPlan((prev) => {
        const field = scope === 'pinned' ? 'manualPinnedOrder' : 'manualTodayOrder';
        const sortField = scope === 'pinned' ? 'pinnedSortMode' : 'sortMode';
        const nextOrder = reorderManualExperimentIds(visibleIds, prev[field], targetId, action);
        return {
          ...prev,
          [sortField]: 'manual',
          [field]: nextOrder
        };
      });
    },
    [persistTodayPlan]
  );

  const archiveExperiments = async (ids = []) => {
    const list = [...new Set(asArray(ids).filter(Boolean))];
    const blocked = [];
    const saved = [];
    const pending = [];
    const failed = [];
    const nowIso = new Date().toISOString();

    for (const id of list) {
      const target = allExperimentsRef.current.find((e) => e.id === id);
      if (!target) continue;
      const check = canArchiveExperiment(target);
      if (!check.allowed) {
        blocked.push({ id, code: target.code, reason: check.reason });
        continue;
      }
      const res = await updateExperiment(id, { archived: true, archivedAt: nowIso });
      if (res?.success) {
        if (res.pending) pending.push(id);
        else saved.push(id);
      } else {
        failed.push({ id, code: target.code, reason: res?.error?.message || 'Lưu thất bại' });
      }
    }
    if (saved.length > 0 || pending.length > 0) {
      removeExperimentsFromToday([...saved, ...pending]);
    }
    return { saved, pending, blocked, failed };
  };

  const unarchiveExperiments = async (ids = []) => {
    const list = [...new Set(asArray(ids).filter(Boolean))];
    const saved = [], failed = [], pending = [];
    for (const id of list) {
      const res = await updateExperiment(id, { archived: false, archivedAt: null });
      if (res?.success) (res.pending ? pending : saved).push(id);
      else failed.push({code:allExperimentsRef.current.find(e=>e.id===id)?.code || id, reason:res?.error?.message || 'Không thể khôi phục'});
    }
    return { saved, failed, pending };
  };

  // ============================================================================
  // P0 #5: BATCH PROJECT / SERIES GROUPING WITH PREVIEW & SAFE UNDO
  // ============================================================================
  const commitGroupingOperation = async (preview) => {
    if (!preview || !preview.canCommit) {
      throw new Error('Dữ liệu gom nhóm chưa hợp lệ hoặc có mục không đủ quyền.');
    }
    const report = { operationId: preview.operationId, saved: [], pending: [], failed: [], conflicts: [] };
    const undoEntries = [];

    for (const row of preview.rows) {
      if (!row.authorized || !row.changed) continue;
      const current = allExperimentsRef.current.find((e) => e.id === row.id);
      if (current?.lastGroupingOpId === preview.operationId) {
        report.saved.push(row.code);
        continue;
      }
      if (!current || current._summaryOnly || current.inTrash ||
          Object.entries(row.undoRecord.before).some(([key,value]) => (current[key] || '') !== value)) {
        report.conflicts.push({id:row.id, code:row.code, message:'Dữ liệu đã thay đổi hoặc chưa tải đủ. Hãy xem lại trước khi gom.'});
        continue;
      }
      const res = await updateExperiment(row.id, row.patch);
      if (res?.success) {
        undoEntries.push(row.undoRecord);
        if (res.pending) report.pending.push(row.code);
        else report.saved.push(row.code);
      } else {
        const after = allExperimentsRef.current.find((e) => e.id === row.id);
        if (after?.demoConflict) {
          undoEntries.push(row.undoRecord);
          report.conflicts.push({ id: row.id, code: row.code, message: after.demoConflict });
        } else {
          report.failed.push({ id: row.id, code: row.code, message: res?.error?.message || 'Lưu thất bại' });
        }
      }
    }

    if (undoEntries.length > 0 && currentUser?.uid) {
      const undoOp = {
        operationId: preview.operationId,
        mode: preview.mode,
        createdAt: new Date().toISOString(),
        summary: `${undoEntries.length} phản ứng (${undoEntries.map((u) => u.code).slice(0, 4).join(', ')}${
          undoEntries.length > 4 ? '…' : ''
        })`,
        entries: undoEntries
      };
      setGroupingUndoHistory((prev) => writeGroupingUndoHistory(currentUser.uid, [undoOp, ...prev]));
    }

    return report;
  };

  const undoGroupingOperation = async (operationId = null) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để hoàn tác.');
    const targetOp = operationId
      ? groupingUndoHistory.find((op) => op.operationId === operationId)
      : groupingUndoHistory[0];
    if (!targetOp) throw new Error('Không còn thao tác gom nhóm nào để hoàn tác.');

    const { patches, skippedConflicts } = buildUndoGroupingPatches({
      experiments: allExperimentsRef.current,
      undoOperation: targetOp,
      currentUid: currentUser.uid
    });

    const restored = [];
    const failed = [];
    for (const item of patches) {
      const res = await updateExperiment(item.experimentId, item.patch);
      if (res?.success) restored.push(item.code);
      else failed.push({ code: item.code, reason: res?.error?.message || 'Không lưu được hoàn tác' });
    }

    if (restored.length > 0 && failed.length === 0) {
      setGroupingUndoHistory((prev) =>
        writeGroupingUndoHistory(
          currentUser.uid,
          prev.filter((op) => op.operationId !== targetOp.operationId)
        )
      );
    }

    return { restored, skippedConflicts, failed };
  };

  // ============================================================================
  // P0 #6, #7 & P1 #14, #19: PERSONAL CHEMICAL LIBRARY, MATRIX BATCH SAVE & SCALE
  // ============================================================================
  const saveChemicalToLibrary = (entryInput) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để lưu thư viện hóa chất.');
    const built = createChemicalLibraryEntry(entryInput);
    setChemicalLibrary((prev) => {
      const exists = prev.some((c) => c.id === built.id);
      const next = exists ? prev.map((c) => (c.id === built.id ? built : c)) : [built, ...prev];
      return next;
    });
    return built;
  };

  const deleteChemicalFromLibrary = (chemId) => {
    if (!currentUser?.uid) return;
    setChemicalLibrary((prev) => prev.filter((c) => c.id !== chemId));
  };

  const mergeChemicalsInLibrary = (primaryId, secondaryId) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập.');
    const primary = chemicalLibrary.find((c) => c.id === primaryId);
    const secondary = chemicalLibrary.find((c) => c.id === secondaryId);
    const preview = previewMergeChemicalEntries(primary, secondary);
    setChemicalLibrary((prev) =>
      prev.filter(c=>c.id!==secondaryId).map(c=>c.id===primaryId ? preview.merged : c)
    );
    return preview.merged;
  };

  const addSynthesizedProductToLibrary = ({ experimentId, sampleId = null, customName = '', aliases = [] } = {}) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập.');
    const exp = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!exp) throw new Error('Không tìm thấy phản ứng nguồn.');
    const smp = sampleId ? asArray(exp.samples).find((s) => s.id === sampleId) : null;
    const entry = registerSynthesizedProductToLibrary({
      experiment: exp,
      sample: smp,
      customName,
      aliases
    });
    setChemicalLibrary((prev) => [entry, ...prev]);
    return entry;
  };

  /**
   * Saves a batch of new experiments created by ReactionMatrixModal.
   * Accepts `alreadySavedIds` so retrying after a partial network/save failure ONLY attempts unsaved runs!
   */
  const createRunsFromMatrix = async (
    experimentsToCreate = [],
    { alreadySavedIds = new Set(), addToToday = false } = {}
  ) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để tạo loạt phản ứng.');
    const pendingToSave = asArray(experimentsToCreate).filter((e) => e && !alreadySavedIds.has(e.id));
    const newlySaved = [];
    const pendingSyncIds = [];
    const failedRuns = [];

    for (const run of pendingToSave) {
      const tagged = deriveExperiment({
        ...run,
        creatorId: currentUser.uid,
        creatorEmail: currentUser.email,
        creatorName: currentUser.displayName || currentUser.email || 'Nghiên cứu viên'
      });
      beginSave(tagged.id);
      const optimistic = [tagged, ...allExperimentsRef.current.filter((e) => e.id !== tagged.id)];
      allExperimentsRef.current = optimistic;
      setAllExperiments(optimistic);
      try {
        const res = requireSuccess(await saveExperimentData(tagged, { user: currentUser }));
        newlySaved.push(res.data || tagged);
        if (res.pending) pendingSyncIds.push(tagged.id);
      } catch (err) {
        const after = allExperimentsRef.current.find((e) => e.id === tagged.id);
        if (after && !after.demoPending && !after.demoConflict) {
          const rolled = allExperimentsRef.current.filter((e) => e.id !== tagged.id);
          allExperimentsRef.current = rolled;
          setAllExperiments(rolled);
        }
        failedRuns.push({ experiment: tagged, error: err?.message || 'Không lưu được mẻ này.' });
      } finally {
        endSave(tagged.id);
      }
    }

    if (currentUser?.uid && newlySaved.length > 0 && !allExperimentsRef.current.some((i) => i?._summaryOnly)) {
      writeAccountSummaryCache(currentUser.uid, allExperimentsRef.current);
    }

    if (addToToday && newlySaved.length > 0) {
      addExperimentsToToday(newlySaved.map((r) => r.id));
    }

    return {
      savedRuns: newlySaved,
      pendingIds: pendingSyncIds,
      failedRuns
    };
  };

  const createScaledExperiment = async (sourceId, scaleOptions = {}) => {
    let source = allExperimentsRef.current.find((e) => e.id === sourceId);
    if (!source) throw new Error('Không tìm thấy phản ứng nguồn để đổi quy mô.');
    if (source._summaryOnly) {
      source = (await hydrateFullExperiment(sourceId)) || source;
    }
    const built = buildScaledExperimentDraft(source, {
      ...scaleOptions,
      user: currentUser
    });
    const res = await createRunsFromMatrix([built.experiment], {
      addToToday: Boolean(scaleOptions.addToToday)
    });
    if (res.failedRuns.length > 0) {
      throw new Error(res.failedRuns[0].error);
    }
    return { ...built, savedExperiment: res.savedRuns[0] };
  };

  // ============================================================================
  // P0 #8: SHARED MULTI-REACTION TLC PLATE OPERATIONS
  // ============================================================================
  const saveSharedTlcPlate = async (plateInput = {}) => {
    if (!currentUser?.uid) throw new Error('Cần đăng nhập để lưu bản TLC chung.');
    const sharedPlate = buildSharedTlcPlate({
      ...plateInput,
      creatorId: currentUser.uid
    });

    const report = { sharedPlate, saved: [], pending: [], failed: [] };

    for (const expId of sharedPlate.participantExperimentIds) {
      let target = allExperimentsRef.current.find((e) => e.id === expId);
      if (!target || target.inTrash || target.creatorId !== currentUser.uid) {
        report.failed.push({ id: expId, reason: 'Không tìm thấy hoặc không có quyền ghi trên phản ứng này.' });
        continue;
      }
      if (target._summaryOnly) {
        target = (await hydrateFullExperiment(expId)) || target;
      }
      if (target._summaryOnly) {
        report.failed.push({id:expId, code:target.code, reason:'Chưa tải đủ dữ liệu TLC'});
        continue;
      }
      const projected = projectSharedPlateForExperiment(sharedPlate, target);
      const existingTimeline = asArray(target.tlcTimeline);
      const existsIdx = existingTimeline.findIndex(
        (p) => p.sharedTlcId === sharedPlate.sharedTlcId || p.id === sharedPlate.sharedTlcId
      );
      const nextTimeline =
        existsIdx >= 0
          ? existingTimeline.map((p, idx) => (idx === existsIdx ? projected : p))
          : [projected, ...existingTimeline];

      const res = await updateExperiment(expId, { tlcTimeline: nextTimeline });
      if (res?.success) {
        if (res.pending) report.pending.push(target.code);
        else report.saved.push(target.code);
      } else {
        report.failed.push({ id: expId, code: target.code, reason: res?.error?.message || 'Lưu thất bại' });
      }
    }

    return report;
  };

  const unlinkExperimentFromSharedTlc = async (sharedTlcId, unlinkExperimentId) => {
    const patches = buildUnlinkExperimentFromSharedTlcPatches(
      allExperimentsRef.current,
      sharedTlcId,
      unlinkExperimentId
    );
    const results = [];
    for (const item of patches) {
      const target = allExperimentsRef.current.find((e) => e.id === item.experimentId);
      if (!target || target.inTrash || target.creatorId !== currentUser?.uid) continue;
      results.push(await updateExperiment(item.experimentId, item.patch, {allowedDeletes:[sharedTlcId]}));
    }
    return results;
  };

  // ============================================================================
  // P1 #9, #10 & #17: BULK TIMERS, BULK BENCH UPDATES & OPTIMAL CONDITION
  // ============================================================================
  const executeBulkTimerAction = async (
    ids = [],
    { action = 'start', note = '', operationId = `btimer-${crypto.randomUUID()}` } = {}
  ) => {
    const actionIso = new Date().toISOString();
    const preview = previewBulkTimerOperation(allExperimentsRef.current, ids, action);
    const report = {
      operationId,
      action,
      saved: [],
      pending: [],
      failed: [],
      skipped: preview.skipped.map((s) => ({ id: s.experiment.id, code: s.experiment.code, reason: s.reason }))
    };

    for (const exp of preview.valid) {
      let full = exp._summaryOnly ? (await hydrateFullExperiment(exp.id)) || exp : exp;
      if (full._summaryOnly) {
        report.failed.push({id:exp.id,code:exp.code,reason:'Chưa tải đủ lịch sử'});
        continue;
      }
      const patch = buildBulkTimerPatchForExperiment(full, {
        action,
        actionIso,
        operationId,
        note
      });
      if (!patch) continue;
      const res = await updateExperiment(full.id, patch);
      if (res?.success) {
        if (res.pending) report.pending.push(full.code);
        else report.saved.push(full.code);
      } else {
        report.failed.push({ id: full.id, code: full.code, reason: res?.error?.message || 'Lưu thất bại' });
      }
    }

    return report;
  };

  const executeBulkBenchUpdate = async (
    ids = [],
    {
      temperature = '',
      stirringSpeed = '',
      quickNoteText = '',
      noteTimestamp = '',
      checkpointMinutes = '',
      checkpointKind = 'tlc',
      checkpointLabel = ''
    } = {}
  ) => {
    const cleanIds = [...new Set(asArray(ids).filter(Boolean))];
    const nowIso = noteTimestamp ? new Date(noteTimestamp).toISOString() : new Date().toISOString();
    const report = { saved: [], pending: [], failed: [] };

    for (const id of cleanIds) {
      let target = allExperimentsRef.current.find((e) => e.id === id);
      if (!target || target.inTrash || target.archived) continue;
      if (target._summaryOnly) {
        target = (await hydrateFullExperiment(id)) || target;
      }

      if (target._summaryOnly) {
        report.failed.push({id,code:target.code,reason:'Chưa tải đủ dữ liệu'});
        continue;
      }
      const patch = {};
      if (String(temperature || '').trim() || String(stirringSpeed || '').trim()) {
        patch.reactionTimer = {
          ...target.reactionTimer,
          ...(String(temperature || '').trim() ? { temperature: String(temperature).trim() } : {}),
          ...(String(stirringSpeed || '').trim() ? { stirringSpeed: String(stirringSpeed).trim() } : {})
        };
      }

      if (String(quickNoteText || '').trim()) {
        const noteEntry = {
          id: `qnote-${crypto.randomUUID()}`,
          text: String(quickNoteText).trim(),
          createdAt: nowIso
        };
        patch.quickNotes = [noteEntry, ...asArray(target.quickNotes)];
      }

      const mins = Number(String(checkpointMinutes || '').replace(',', '.'));
      if (Number.isFinite(mins) && mins > 0) {
        const chk = createCheckpoint({
          kind: checkpointKind,
          offsetMinutes: mins,
          label: String(checkpointLabel || '').trim() || undefined,
          reactionTimer: patch.reactionTimer || target.reactionTimer
        });
        patch.checkpoints = [...asArray(target.checkpoints), chk];
      }

      if (Object.keys(patch).length === 0) continue;
      const res = await updateExperiment(id, patch);
      if (res?.success) {
        if (res.pending) report.pending.push(target.code);
        else report.saved.push(target.code);
      } else {
        report.failed.push({ id, code: target.code, reason: res?.error?.message || 'Lưu thất bại' });
      }
    }

    return report;
  };

  const markOptimalCondition = async (experimentId, { isOptimal = true, reason = '' } = {}) => {
    const target = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!target || target.inTrash) throw new Error('Không tìm thấy phản ứng.');
    const payload = isOptimal
      ? {
          isOptimal: true,
          reason: String(reason || '').trim(),
          markedAt: new Date().toISOString()
        }
      : null;
    return requireSuccess(await updateExperiment(experimentId, { optimalCondition: payload }));
  };

  const repeatOptimalExperiment = async (
    experimentId,
    { newCode = '', newTitle = '', addToToday = true } = {}
  ) => {
    let source = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!source || source.inTrash) throw new Error('Không tìm thấy phản ứng tối ưu để lặp lại.');
    if (source._summaryOnly) {
      source = (await hydrateFullExperiment(experimentId)) || source;
    }
    const created = await createRunsFromTemplate({
      source,
      baseCode: String(newCode || `${source.code}-REP`).trim(),
      baseTitle: String(newTitle || `${source.title} (Lặp lại điều kiện tối ưu)`).trim(),
      projectName: source.projectName || '',
      seriesId: source.seriesId || '',
      seriesName: source.seriesName || '',
      conditionLabel: `Lặp lại từ ${source.code}${source.conditionLabel ? ` · ${source.conditionLabel}` : ''}`
    });
    if (created[0]) {
      await updateExperiment(created[0].id, {
        repeatedFromExperimentId: source.id,
        repeatedFromCode: source.code || '',
        ...(source.projectId ? { projectId: source.projectId } : {}),
        ...(source.topicId ? { topicId: source.topicId, topicName: source.topicName || '' } : {})
      });
      if (addToToday) addExperimentsToToday([created[0].id]);
    }
    return created[0];
  };

  // ============================================================================
  // WAVE 2: SAMPLE REGISTRY, QR LINEAGE & ANALYTICAL RECORD LINKING
  // ============================================================================
  const allUserSamples = useMemo(
    () => collectAllUserSamples(experiments),
    [experiments]
  );

  const createExperimentSample = async (experimentId, sampleOptions = {}) => {
    let target = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!target || target.inTrash) throw new Error('Không tìm thấy phản ứng hợp lệ để tạo mẫu.');
    if (target.demoConflict) {
      setConflictTargetId(experimentId);
      throw new Error('Hồ sơ đang có bản nháp chờ đối chiếu xung đột. Hãy xử lý đối chiếu để tránh tạo mẫu trùng.');
    }
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(experimentId)) || target;
    }

    const allExistingCodes = allExperimentsRef.current
      .filter((e) => !e.inTrash)
      .flatMap((e) => asArray(e.samples).map((s) => s.sampleCode))
      .filter(Boolean);

    const newSample = createSampleRecord({
      ...sampleOptions,
      experiment: target,
      allExistingCodes
    });

    const saved = requireSuccess(await updateExperiment(experimentId, {
      samples: [newSample, ...asArray(target.samples)]
    }));
    return { sample: newSample, pending: Boolean(saved.pending) };
  };

  const updateExperimentSample = async (experimentId, sampleId, patchFields = {}) => {
    let target = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!target || target.inTrash) return;
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(experimentId)) || target;
    }

    if (patchFields.sampleCode) {
      const candidateCode = normalizeSampleCode(patchFields.sampleCode);
      const duplicate = allExperimentsRef.current
        .filter((e) => !e.inTrash)
        .flatMap((e) => asArray(e.samples))
        .find((s) => s.id !== sampleId && normalizeSampleCode(s.sampleCode) === candidateCode);
      if (duplicate) {
        throw new Error(`Mã mẫu "${candidateCode}" đã được dùng cho mẫu khác.`);
      }
      patchFields = { ...patchFields, sampleCode: candidateCode };
    }

    const nowIso = new Date().toISOString();
    const updatedSamples = asArray(target.samples).map((s) =>
      s.id === sampleId ? { ...s, ...patchFields, updatedAt: nowIso } : s
    );
    return await updateExperiment(experimentId, { samples: updatedSamples });
  };

  const deleteExperimentSample = async (experimentId, sampleId) => {
    let target = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!target || target.inTrash) return;
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(experimentId)) || target;
    }
    const updatedSamples = asArray(target.samples).filter((s) => s.id !== sampleId);
    return await updateExperiment(experimentId, { samples: updatedSamples });
  };

  const attachAnalyticalResultToSample = async (experimentId, sampleId, recordInput = {}) => {
    let target = allExperimentsRef.current.find((e) => e.id === experimentId);
    if (!target || target.inTrash) throw new Error('Không tìm thấy phản ứng gốc của mẫu.');
    if (target.demoConflict) {
      setConflictTargetId(experimentId);
      throw new Error('Hồ sơ đang có bản nháp chờ đối chiếu xung đột. Hãy xử lý đối chiếu để tránh tạo kết quả trùng.');
    }
    if (target._summaryOnly) {
      target = (await hydrateFullExperiment(experimentId)) || target;
    }
    const matchedSample = asArray(target.samples).find((s) => s.id === sampleId);
    if (!matchedSample) throw new Error('Không tìm thấy mẫu cần gắn kết quả.');

    const kind = recordInput.kind || 'HPLC';
    const { shouldSyncHplcArea, areaText } = prepareHplcAnalyticsSync({
      kind,
      syncHplcArea: Boolean(recordInput.syncHplcPurity),
      hplcArea: recordInput.hplcAreaPercent ?? ''
    });

    const nowIso = new Date().toISOString();
    const newRecord = {
      id: crypto.randomUUID(),
      kind,
      sampleId: matchedSample.sampleCode,
      sampleRefId: matchedSample.id,
      method: String(recordInput.method || '').trim() || 'Chuẩn nội bộ',
      expected: String(recordInput.expected || '').trim(),
      found: String(recordInput.found || '').trim(),
      solvent: String(recordInput.solvent || '').trim(),
      instrument: String(recordInput.instrument || '').trim(),
      notes: String(recordInput.notes || '').trim(),
      attachments: asArray(recordInput.attachments),
      observedAt: nowIso
    };

    const updatedSamples = asArray(target.samples).map((s) =>
      s.id === sampleId ? { ...s, analysisStatus: 'analyzed', updatedAt: nowIso } : s
    );

    const patch = {
      samples: updatedSamples,
      analytics: {
        records: [newRecord, ...asArray(target.analytics?.records)]
      }
    };

    if (shouldSyncHplcArea) {
      patch.columnAndYield = {
        ...target.columnAndYield,
        eppendorfYield: {
          ...target.columnAndYield?.eppendorfYield,
          purityHplc: areaText,
          hplcConfirmed: true
        }
      };
    }

    const saved = requireSuccess(await updateExperiment(experimentId, patch));
    return { record: newRecord, pending: Boolean(saved.pending) };
  };

  // Export all user's data to JSON
  const exportAllToJson = () => {
    if (!cloudReconciled || dataLoadState !== 'ready' || userExperiments.some(e=>e._summaryOnly)) {
      alert('Chưa tải đủ thí nghiệm và ảnh. Hãy đồng bộ xong trước khi xuất JSON.');
      return;
    }
    if (userExperiments.length === 0) {
      alert('Chưa có dữ liệu thí nghiệm để xuất tệp JSON.');
      return;
    }
    const dataStr = URL.createObjectURL(new Blob([JSON.stringify(userExperiments, null, 2)], { type: 'application/json' }));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `MedChem_ELN_${currentUser?.displayName || 'Student'}_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    setTimeout(() => URL.revokeObjectURL(dataStr), 10000);
  };

  // Import from JSON
  const importFromJson = async (file) => {
    if (!currentUser?.uid) throw new Error('Chọn tài khoản demo trước khi nhập.');
    if (file.size > 50 * 1024 * 1024) throw new Error('Tệp JSON tối đa 50 MB.');
    const importUser = currentUser;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          if (file.size > 50 * 1024 * 1024) throw new Error('Tệp JSON tối đa 50 MB.');
          const { items: parsed, remoteAssetCount, weighingWarnings } = prepareDemoImport(JSON.parse(e.target.result), { allowRemoteImages: !isDemoBackend });
          // Remap internal batch IDs so Shared TLC lanes & Multi-Step Synthesis edges stay intact on Export -> Re-import!
          const idRemap = new Map(parsed.map((item) => [item.id, `EXP-${crypto.randomUUID()}`]));
          const tagged = parsed.map((item) => {
            const newExpId = idRemap.get(item.id);
            const remappedStoich = asArray(item.stoichiometry).map((row) =>
              row?.sourceSampleRef?.experimentId && idRemap.has(row.sourceSampleRef.experimentId)
                ? {
                    ...row,
                    sourceSampleRef: {
                      ...row.sourceSampleRef,
                      experimentId: idRemap.get(row.sourceSampleRef.experimentId)
                    }
                  }
                : row
            );
            const remappedTlc = asArray(item.tlcTimeline).map((plate) =>
              plate?.isSharedPlate
                ? {
                    ...plate,
                    participantExperimentIds: asArray(plate.participantExperimentIds).map((pid) => idRemap.get(pid) || pid),
                    lanes: asArray(plate.lanes).map((lane) => ({
                      ...lane,
                      experimentId: lane.experimentId ? idRemap.get(lane.experimentId) || lane.experimentId : null
                    }))
                  }
                : plate
            );
            const remappedPredecessors = asArray(item.stepPredecessors).map((pred) =>
              typeof pred === 'string'
                ? idRemap.get(pred) || pred
                : { ...pred, experimentId: idRemap.get(pred.experimentId) || pred.experimentId }
            );

            return {
              ...item,
              id: newExpId,
              sourceId: item.id,
              stoichiometry: remappedStoich,
              tlcTimeline: remappedTlc,
              ...(item.stepPredecessors ? { stepPredecessors: remappedPredecessors } : {}),
              ...(item.repeatedFromExperimentId && idRemap.has(item.repeatedFromExperimentId)
                ? { repeatedFromExperimentId: idRemap.get(item.repeatedFromExperimentId) }
                : {}),
              revision: 0,
              auditTrail: [],
              inTrash: false,
              trashedAt: null,
              creatorId: importUser.uid,
              creatorEmail: importUser.email,
              creatorName: importUser.displayName,
              researcher: item.researcher || importUser.displayName,
              updatedAt: new Date().toISOString()
            };
          });
          const result = requireSuccess(await importDemoExperiments(tagged, importUser));
          setActiveExperimentId(tagged[0].id);
          resolve({ success: true, count: result.count, remoteAssetCount, weighingWarnings });
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = (err) => reject(err);
      reader.readAsText(file);
    });
  };

  return (
    <ExperimentContext.Provider
      value={{
        experiments, // Active experiments strictly filtered to currentUser
        trashedExperiments, // Trashed experiments strictly filtered to currentUser
        allExperiments,
        legacyOwners,
        dataLoadState,
        dataLoadError,
        retryDataLoad: () => setLoadAttempt((attempt) => attempt + 1),
        activeExperiment,
        activeExperimentId,
        setActiveExperimentId,
        updateExperiment,
        createNewExperiment,
        deleteExperiment,
        moveToTrash,
        restoreExperiment,
        permanentlyDeleteExperiment,
        emptyTrash,
        duplicateExperiment,
        exportAllToJson,
        importFromJson,
        syncError,
        clearSyncError: () => setSyncError(''),
        syncNow,
        syncMode,
        isSyncing,
        lastSaved,
        summaryCachedAt,
        cloudReconciled,
        cloudReconciledAt,
        savingIdsSet,
        failedSaveIdsSet,
        conflictTargetId,
        openConflictDialog: (id) => setConflictTargetId(id),
        closeConflictDialog: () => setConflictTargetId(null),
        protocolTemplates,
        saveAsProtocolTemplate,
        deleteProtocolTemplate,
        createRunsFromTemplate,
        templateModalSource,
        openTemplateBuilder,
        closeTemplateBuilder: () => setTemplateModalSource(null),
        // MedChem ELN 3.0 Today Plan, Archive & Bulk Actions
        workspace,
        todayPlanState,
        todayDateKey,
        addExperimentsToToday,
        removeExperimentsFromToday,
        scheduleExperimentsForDate,
        moveExperimentsToTomorrow,
        setWorkbenchSortMode,
        reorderManualWorkbenchItem,
        archiveExperiments,
        unarchiveExperiments,
        // MedChem ELN 3.0 Project Grouping & Undo
        groupingUndoHistory,
        commitGroupingOperation,
        undoGroupingOperation,
        organizerModalConfig,
        openProjectOrganizerModal: (config) => setOrganizerModalConfig(config || { selectedIds: [] }),
        closeProjectOrganizerModal: () => setOrganizerModalConfig(null),
        // MedChem ELN 3.0 Personal Chemical Library, Matrix & Scale-up/down
        chemicalLibrary,
        saveChemicalToLibrary,
        deleteChemicalFromLibrary,
        mergeChemicalsInLibrary,
        addSynthesizedProductToLibrary,
        chemLibraryModalOpen,
        setChemLibraryModalOpen,
        matrixModalConfig,
        openReactionMatrixModal: (config) => setMatrixModalConfig(config || { mode: 'blank' }),
        closeReactionMatrixModal: () => setMatrixModalConfig(null),
        createRunsFromMatrix,
        scaleModalSourceId,
        openScaleModal: (id) => setScaleModalSourceId(id),
        closeScaleModal: () => setScaleModalSourceId(null),
        createScaledExperiment,
        // MedChem ELN 3.0 Shared Multi-Reaction TLC
        sharedTlcModalConfig,
        openSharedTlcModal: (config) => setSharedTlcModalConfig(config),
        closeSharedTlcModal: () => setSharedTlcModalConfig(null),
        saveSharedTlcPlate,
        unlinkExperimentFromSharedTlc,
        // MedChem ELN 3.0 Bulk Timers, Bench Updates & Optimal Conditions
        executeBulkTimerAction,
        executeBulkBenchUpdate,
        markOptimalCondition,
        repeatOptimalExperiment,
        togglePinExperiment,
        addExperimentCheckpoint,
        completeExperimentCheckpoint,
        removeExperimentCheckpoint,
        saveQuickBenchUpdate,
        hydrateFullExperiment,
        allUserSamples,
        createExperimentSample,
        updateExperimentSample,
        deleteExperimentSample,
        attachAnalyticalResultToSample,
        uploadImage
      }}
    >
      {children}
    </ExperimentContext.Provider>
  );
};

export const useExperiment = () => {
  const context = useContext(ExperimentContext);
  if (!context) {
    throw new Error('useExperiment must be used within an ExperimentProvider');
  }
  return context;
};
