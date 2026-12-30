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
import { createCheckpoint, syncCheckpointsWithTimer } from '../domain/labWorkbench.js';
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

const ExperimentContext = createContext();

export const ExperimentProvider = ({ children }) => {
  const { currentUser } = useAuth();
  const [allExperiments, setAllExperiments] = useState([]);
  const allExperimentsRef = useRef([]);
  const pendingSaveIdsRef = useRef(new Map());
  const [savingIdsVersion, setSavingIdsVersion] = useState(0);
  const [syncError, setSyncError] = useState('');
  const [summaryCachedAt, setSummaryCachedAt] = useState(null);
  const [cloudReconciled, setCloudReconciled] = useState(false);
  const [cloudReconciledAt, setCloudReconciledAt] = useState(null);
  const [protocolTemplates, setProtocolTemplates] = useState([]);
  const [conflictTargetId, setConflictTargetId] = useState(null);
  const [templateModalSource, setTemplateModalSource] = useState(null);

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
    setDataLoadState('loading');
    setDataLoadError('');
    pendingSaveIdsRef.current.clear();
    setSavingIdsVersion((v) => v + 1);
    setIsSyncing(false);

    if (!currentUser?.uid) {
      setProtocolTemplates([]);
      return;
    }

    setProtocolTemplates(readProtocolTemplates(currentUser.uid));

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
      if (!fullRecord) return existing || null;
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
  const updateExperiment = async (id, updatedFields) => {
    if (!id) return;
    const hasFieldUpdates = updatedFields && Object.keys(updatedFields).length > 0;
    if (!hasFieldUpdates) {
      return await syncNow();
    }
    setIsSyncing(true);
    beginSave(id);

    const baseList = allExperimentsRef.current.length > 0 ? allExperimentsRef.current : allExperiments;
    let target = baseList.find((e) => e.id === id);
    if (!target) {
      endSave(id);
      return;
    }

    if (target._summaryOnly) {
      const hydrated = await hydrateFullExperiment(id);
      if (!hydrated || hydrated._summaryOnly) {
        endSave(id);
        setSyncError('Đang tải hồ sơ đầy đủ từ đám mây, vui lòng thử lại sau giây lát.');
        return { success: false };
      }
      target = hydrated;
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
      const result = requireSuccess(await saveExperimentData(merged, { base: target, patch, user: currentUser }));
      if (currentUser?.uid && !nextList.some((item) => item?._summaryOnly)) {
        writeAccountSummaryCache(currentUser.uid, allExperimentsRef.current);
      }
      return result;
    } catch (err) {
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
        molecularWeight: '0',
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
          { id: 'crude-tube-1', label: 'Ống 1', tareMass: '0', grossMass: '0', crudeMass: 0 }
        ],
        crudeTareMass: '0',
        crudeGrossMass: '0',
        crudeMass: '0',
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
            { id: 'tube-1', label: 'Ống 1', tareMass: '0', grossMass: '0', productMass: 0 }
          ],
          tubeTareMass: '0',
          tubeGrossMass: '0',
          productMass: 0,
          targetMW: '0',
          theoreticalYield: 0,
          yieldPercent: 0,
          purityHplc: '',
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
    if (!target) {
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
    if (!target) {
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
          purityHplc: areaText
        }
      };
    }

    const saved = requireSuccess(await updateExperiment(experimentId, patch));
    return { record: newRecord, pending: Boolean(saved.pending) };
  };

  // Export all user's data to JSON
  const exportAllToJson = () => {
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
          const tagged = parsed.map((item) => ({
            ...item, id: `EXP-${crypto.randomUUID()}`, sourceId: item.id,
            revision: 0, auditTrail: [], inTrash: false, trashedAt: null,
            creatorId: importUser.uid, creatorEmail: importUser.email,
            creatorName: importUser.displayName, researcher: item.researcher || importUser.displayName,
            updatedAt: new Date().toISOString()
          }));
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
