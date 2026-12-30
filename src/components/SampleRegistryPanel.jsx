import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  QrCode,
  Search,
  Plus,
  Printer,
  Camera,
  X,
  FlaskConical,
  MapPin,
  Scale,
  ArrowRight,
  Trash2,
  CheckCircle2,
  Layers,
  FileCheck2
} from 'lucide-react';
import { useExperiment } from '../context/ExperimentContext';
import { useDialogKeys } from '../hooks/useDialogKeys.js';
import { usePersistedCollapse } from '../hooks/usePersistedCollapse';
import { CollapseToggleButton } from './CollapseToggleButton';
import { DecimalInput } from './DecimalInput.jsx';
import { formatDecimal } from '../domain/display.js';
import { renderQrCodeSvg } from '../domain/qrCodeSvg.js';
import {
  SAMPLE_ANALYSIS_STATUSES,
  SAMPLE_ORIGIN_TYPES,
  buildSampleQrPayload,
  findSamplesByQuery,
  parseSampleLookupQuery,
  prepareHplcAnalyticsSync,
  resolveSampleFullLineage,
  traceLineageFromAnalyticalRecord
} from '../domain/sampleLineage.js';

function QrSvgBox({ payload, className = 'w-20 h-20' }) {
  const svgMarkup = useMemo(() => {
    try {
      return renderQrCodeSvg(payload, { margin: 2 });
    } catch {
      return '';
    }
  }, [payload]);

  if (!svgMarkup) return null;
  const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  return (
    <img
      src={dataUri}
      alt={`QR ${payload}`}
      className={`${className} object-contain bg-white rounded-lg border border-slate-200 p-1 flex-shrink-0`}
    />
  );
}

function getAnalysisStatusBadge(statusId) {
  switch (statusId) {
    case 'submitted_hplc':
      return { label: 'Đã gửi HPLC / LC-MS', cls: 'bg-amber-100 text-amber-950 border-amber-300' };
    case 'submitted_nmr':
      return { label: 'Đã gửi NMR / HRMS', cls: 'bg-indigo-100 text-indigo-950 border-indigo-300' };
    case 'analyzed':
      return { label: 'Đã có kết quả phổ', cls: 'bg-emerald-100 text-emerald-950 border-emerald-300' };
    case 'archived':
      return { label: 'Lưu mẫu đối chiếu', cls: 'bg-teal-100 text-teal-950 border-teal-300' };
    default:
      return { label: 'Chờ phân tích', cls: 'bg-slate-100 text-slate-800 border-slate-300' };
  }
}

function getOriginBadge(originType) {
  const found = SAMPLE_ORIGIN_TYPES.find((o) => o.id === originType);
  return found ? found.label : 'Mẫu thực nghiệm';
}

export function SampleRegistryPanel({
  mode = 'global', // 'global' | 'experiment'
  experiment = null,
  onNavigateToExperiment
}) {
  const {
    experiments,
    createExperimentSample,
    updateExperimentSample,
    deleteExperimentSample,
    attachAnalyticalResultToSample,
    openConflictDialog,
    uploadImage
  } = useExperiment();

  const [isSectionOpen, , toggleSectionOpen] = usePersistedCollapse(
    experiment?.id,
    'samples',
    true
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedSampleKey, setSelectedSampleKey] = useState(null); // { expId, sampleId }
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState('');
  const [printLabelsPreview, setPrintLabelsPreview] = useState(null); // array of resolved entries

  // Create Sample Form State
  const [targetExpId, setTargetExpId] = useState(experiment?.id || '');
  const [originType, setOriginType] = useState('purified');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedEppTubeId, setSelectedEppTubeId] = useState('');
  const [selectedCrudeTubeId, setSelectedCrudeTubeId] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [sampleLabel, setSampleLabel] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [initialAmount, setInitialAmount] = useState('');
  const [amountUnit, setAmountUnit] = useState('mg');
  const [sampleNotes, setSampleNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  // Quick Analytical Result Form inside Sample Inspector
  const [anaKind, setAnaKind] = useState('HPLC');
  const [anaMethod, setAnaMethod] = useState('');
  const [anaFound, setAnaFound] = useState('');
  const [anaNotes, setAnaNotes] = useState('');
  const [syncHplcArea, setSyncHplcArea] = useState(false);
  const [hplcArea, setHplcArea] = useState('');
  const [analyticsFeedback, setAnalyticsFeedback] = useState(null);
  const [sampleSaveNotice, setSampleSaveNotice] = useState(null);

  // Quick Sample TLC Attachment Form inside Sample Inspector
  const [tlcEluent, setTlcEluent] = useState('');
  const [tlcRf, setTlcRf] = useState('');
  const [tlcNotes, setTlcNotes] = useState('');

  const videoRef = useRef(null);
  const scanStreamRef = useRef(null);

  const scopedExperiments = useMemo(
    () => (mode === 'experiment' && experiment ? [experiment] : experiments),
    [mode, experiment, experiments]
  );

  // Support URL hash #sample=CODE deep-linking on initial mount
  useEffect(() => {
    if (mode !== 'global' || typeof window === 'undefined') return;
    const checkHash = () => {
      if (window.location.hash && window.location.hash.includes('sample=')) {
        const code = parseSampleLookupQuery(window.location.hash);
        if (code) setSearchQuery(code);
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [mode]);

  const filteredEntries = useMemo(() => {
    const matched = findSamplesByQuery(scopedExperiments, searchQuery);
    if (statusFilter === 'all') return matched;
    return matched.filter((entry) => (entry.sample.analysisStatus || 'pending') === statusFilter);
  }, [scopedExperiments, searchQuery, statusFilter]);

  // All analytical records across scoped experiments for direct "Trace from HPLC result" lookup!
  const recentAnalyticalRecords = useMemo(() => {
    const list = [];
    for (const exp of scopedExperiments) {
      if (!exp || exp.inTrash) continue;
      for (const rec of exp.analytics?.records || []) {
        list.push({ record: rec, experiment: exp });
      }
    }
    return list;
  }, [scopedExperiments]);

  const activeInspectedEntry = useMemo(() => {
    if (!selectedSampleKey) return null;
    const exp = scopedExperiments.find((e) => e.id === selectedSampleKey.expId) ||
      experiments.find((e) => e.id === selectedSampleKey.expId);
    if (!exp) return null;
    const smp = (exp.samples || []).find((s) => s.id === selectedSampleKey.sampleId);
    if (!smp) return null;
    return resolveSampleFullLineage(smp, exp);
  }, [selectedSampleKey, scopedExperiments, experiments]);

  useEffect(() => {
    setAnalyticsFeedback(null);
    setAnaKind('HPLC');
    setAnaMethod('');
    setAnaFound('');
    setAnaNotes('');
    setHplcArea('');
    setSyncHplcArea(false);
    if (!activeInspectedEntry) return;
    const existingTlc = activeInspectedEntry.sample.attachedTlc;
    setTlcEluent(existingTlc?.eluent || activeInspectedEntry.experiment?.columnAndYield?.columnParams?.eluentGradient || 'Hexan : EtOAc (3 : 1)');
    setTlcRf(existingTlc?.rf != null ? String(existingTlc.rf) : '');
    setTlcNotes(existingTlc?.notes || '');
  }, [activeInspectedEntry?.sample?.id]);

  // Live Camera QR Scanner via BarcodeDetector (with graceful fallback to image file or manual code)
  useEffect(() => {
    if (!scannerOpen) return;
    let active = true;
    let rafId = null;

    const startCamera = async () => {
      setScannerError('');
      if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
        setScannerError('Trình duyệt này không hỗ trợ quét QR trực tiếp qua luồng video. Bạn có thể chụp ảnh nhãn QR bên dưới hoặc nhập mã chữ in trên nhãn.');
        return;
      }
      if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
        try {
          const formats = await window.BarcodeDetector.getSupportedFormats();
          if (Array.isArray(formats) && !formats.includes('qr_code')) {
            setScannerError('Bộ đọc mã của trình duyệt chưa hỗ trợ định dạng QR. Hãy nhập trực tiếp mã chữ in đậm trên nhãn.');
            return;
          }
        } catch {}
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError('Không mở được camera trên thiết bị này. Hãy nhập mã chữ in trên nhãn.');
        return;
      }
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        scanStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const scanFrame = async () => {
          if (!active || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                handleQrDecoded(codes[0].rawValue);
                return;
              }
            }
          } catch {}
          rafId = requestAnimationFrame(scanFrame);
        };
        rafId = requestAnimationFrame(scanFrame);
      } catch (err) {
        setScannerError('Chưa cấp quyền Camera hoặc thiết bị không có Camera. Hãy nhập trực tiếp mã chữ trên nhãn.');
      }
    };

    void startCamera();
    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (scanStreamRef.current) {
        scanStreamRef.current.getTracks().forEach((t) => t.stop());
        scanStreamRef.current = null;
      }
    };
  }, [scannerOpen]);

  const handleQrDecoded = (rawText) => {
    const parsed = parseSampleLookupQuery(rawText);
    setScannerOpen(false);
    if (!parsed) return;
    setSearchQuery(parsed);
    const matches = findSamplesByQuery(experiments, parsed);
    if (matches.length === 1) {
      setSelectedSampleKey({
        expId: matches[0].experiment.id,
        sampleId: matches[0].sample.id
      });
    }
  };

  const handleDecodeQrFromPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!('BarcodeDetector' in window)) {
      setScannerError('Trình duyệt chưa hỗ trợ giải mã ảnh QR tự động; vui lòng gõ mã chữ trên nhãn (VD: SYN04-GOP1).');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const found = await detector.detect(bitmap);
      if (found && found.length > 0 && found[0].rawValue) {
        handleQrDecoded(found[0].rawValue);
      } else {
        setScannerError('Không tìm thấy mã QR rõ nét trong ảnh. Bạn hãy gõ mã chữ in đậm trên nhãn nhé!');
      }
    } catch {
      setScannerError('Không đọc được ảnh QR; vui lòng gõ mã chữ in trên nhãn.');
    }
  };

  useDialogKeys({
    active: Boolean(createModalOpen || activeInspectedEntry || scannerOpen || printLabelsPreview),
    onClose: () => {
      if (printLabelsPreview) setPrintLabelsPreview(null);
      else if (scannerOpen) setScannerOpen(false);
      else if (createModalOpen) setCreateModalOpen(false);
      else setSelectedSampleKey(null);
    },
    busy
  });

  const openCreateModal = (presetOrigin = 'purified') => {
    const defaultExp = experiment || experiments[0] || null;
    setTargetExpId(defaultExp?.id || '');
    setOriginType(presetOrigin);
    setSelectedGroupId(defaultExp?.columnAndYield?.fractionGroups?.[0]?.id || '');
    setSelectedEppTubeId(defaultExp?.columnAndYield?.eppendorfYield?.tubes?.[0]?.id || '');
    setSelectedCrudeTubeId(defaultExp?.workup?.crudeTubes?.[0]?.id || '');
    setCustomCode('');
    setSampleLabel('');
    setStorageLocation('');
    setInitialAmount('');
    setAmountUnit(defaultExp?.units?.mass || 'g');
    setSampleNotes('');
    setFormError('');
    setCreateModalOpen(true);
  };

  const formExperiment = useMemo(
    () => (mode === 'experiment' && experiment ? experiment : experiments.find((e) => e.id === targetExpId) || null),
    [mode, experiment, experiments, targetExpId]
  );

  const handleCreateSampleSubmit = async (e) => {
    e.preventDefault();
    if (!formExperiment) {
      setFormError('Vui lòng chọn phản ứng nguồn.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const { sample: created, pending } = await createExperimentSample(formExperiment.id, {
        originType,
        customCode,
        label: sampleLabel,
        storageLocation,
        initialAmount,
        amountUnit,
        notes: sampleNotes,
        crudeTubeId: originType === 'crude' ? selectedCrudeTubeId : null,
        groupId:
          originType === 'fraction_pool' || originType === 'purified'
            ? selectedGroupId || null
            : null,
        eppendorfTubeId: originType === 'purified' ? selectedEppTubeId : null
      });
      setCreateModalOpen(false);
      setSampleSaveNotice({
        sampleId: created.id,
        pending,
        message: pending
          ? 'Đã lưu mẫu trên máy · Chờ đồng bộ. Nhãn đã có mã để in tạm và sẽ đồng bộ khi có mạng.'
          : 'Đã lưu mẫu.'
      });
      setSelectedSampleKey({ expId: formExperiment.id, sampleId: created.id });
    } catch (err) {
      setFormError(err.message || 'Không tạo được mã mẫu.');
    } finally {
      setBusy(false);
    }
  };

  const handleAttachAnalyticsSubmit = async (e) => {
    e.preventDefault();
    if (!activeInspectedEntry) return;
    setBusy(true);
    setAnalyticsFeedback(null);
    try {
      const { shouldSyncHplcArea, areaText } = prepareHplcAnalyticsSync({
        kind: anaKind,
        syncHplcArea,
        hplcArea
      });
      if (!anaFound.trim() && !anaMethod.trim() && !shouldSyncHplcArea) {
        throw new Error('Nhập kết quả đo hoặc phương pháp trước khi lưu.');
      }
      const { pending } = await attachAnalyticalResultToSample(
        activeInspectedEntry.experiment.id,
        activeInspectedEntry.sample.id,
        {
          kind: anaKind,
          method: anaMethod.trim() || (anaKind === 'HPLC' ? 'RP-HPLC 254 nm' : 'Chuẩn phòng phân tích'),
          found: anaFound.trim(),
          notes: anaNotes.trim(),
          syncHplcPurity: shouldSyncHplcArea,
          hplcAreaPercent: shouldSyncHplcArea ? areaText : ''
        }
      );
      setAnaFound('');
      setAnaNotes('');
      setHplcArea('');
      setSyncHplcArea(false);
      setAnalyticsFeedback({
        pending,
        message: pending
          ? 'Đã lưu kết quả trên máy · Chờ đồng bộ.'
          : 'Đã lưu kết quả.'
      });
    } catch (error) {
      setAnalyticsFeedback({
        error: true,
        message: error?.message || 'Không lưu được kết quả phân tích.'
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSampleTlc = async () => {
    if (!activeInspectedEntry) return;
    setBusy(true);
    try {
      await updateExperimentSample(
        activeInspectedEntry.experiment.id,
        activeInspectedEntry.sample.id,
        {
          attachedTlc: {
            ...(activeInspectedEntry.sample.attachedTlc || {}),
            eluent: tlcEluent.trim(),
            rf: tlcRf.trim(),
            notes: tlcNotes.trim(),
            timestamp:
              activeInspectedEntry.sample.attachedTlc?.timestamp || new Date().toISOString()
          }
        }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUploadSampleTlcImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeInspectedEntry) return;
    setBusy(true);
    try {
      const dataUrl = await uploadImage(file, 'sample_tlc');
      await updateExperimentSample(
        activeInspectedEntry.experiment.id,
        activeInspectedEntry.sample.id,
        {
          attachedTlc: {
            eluent: tlcEluent.trim(),
            rf: tlcRf.trim(),
            notes: tlcNotes.trim(),
            imageUrl: dataUrl,
            timestamp: new Date().toISOString()
          }
        }
      );
    } finally {
      setBusy(false);
    }
  };

  const bodyContent = (
    <div className="p-4 sm:p-5 space-y-4">
      {/* Search / QR Scan / Print Labels Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Quét QR hoặc gõ mã chữ trên nhãn (VD: SYN04-GOP1), vị trí tủ lưu..."
              className="w-full bg-slate-50 border border-slate-300 focus:border-teal-600 rounded-xl pl-10 pr-3 py-2.5 text-xs sm:text-sm font-medium focus:outline-none min-h-[44px]"
            />
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px] cursor-pointer flex-shrink-0"
            title="Mở camera quét nhãn QR lọ mẫu"
          >
            <Camera className="w-4 h-4 text-teal-400" />
            <span>Quét QR</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filteredEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setPrintLabelsPreview(filteredEntries)}
              className="bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
              title="Xem trước và in bộ nhãn QR + mã chữ dán lọ mẫu"
            >
              <Printer className="w-4 h-4 text-slate-600" />
              <span>In nhãn QR ({filteredEntries.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openCreateModal('purified')}
            className="bg-teal-600 hover:bg-teal-700 text-white px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 min-h-[44px] cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>+ Tạo mã mẫu & QR</span>
          </button>
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold min-h-[38px] whitespace-nowrap cursor-pointer ${
            statusFilter === 'all'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          Tất cả ({findSamplesByQuery(scopedExperiments, searchQuery).length})
        </button>
        {SAMPLE_ANALYSIS_STATUSES.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setStatusFilter(st.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold min-h-[38px] whitespace-nowrap cursor-pointer ${
              statusFilter === st.id
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* Reverse Traceability Bar from Analytical Results (HPLC / NMR -> Sample -> Pooled Fractions -> Reaction) */}
      {mode === 'global' && recentAnalyticalRecords.length > 0 && (
        <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5 space-y-2">
          <div className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
            <FileCheck2 className="w-4 h-4 text-indigo-700" />
            <span>Truy xuất ngược từ kết quả phân tích (HPLC / NMR / MS ➔ Mẫu gộp ➔ Ống phân đoạn ➔ Phản ứng):</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {recentAnalyticalRecords.slice(0, 8).map(({ record, experiment: recExp }) => (
              <button
                key={record.id}
                type="button"
                onClick={() => {
                  const traced = traceLineageFromAnalyticalRecord(experiments, record.id);
                  if (traced?.sample) {
                    setSelectedSampleKey({
                      expId: traced.experiment.id,
                      sampleId: traced.sample.id
                    });
                  } else if (recExp) {
                    onNavigateToExperiment?.(recExp.id);
                  }
                }}
                className="bg-white hover:bg-indigo-100/70 text-indigo-950 border border-indigo-200 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 min-h-[38px] cursor-pointer"
              >
                <span className="font-mono font-extrabold text-indigo-800">{record.kind}</span>
                <span>·</span>
                <span className="font-mono">{record.sampleId}</span>
                {record.found && <span className="text-indigo-700">({record.found})</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sample Cards Grid */}
      {filteredEntries.length === 0 ? (
        <div className="text-center py-10 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
          <QrCode className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-xs sm:text-sm font-bold text-slate-800">
            {searchQuery
              ? `Không tìm thấy mẫu khớp với "${searchQuery}"`
              : 'Chưa có mẫu lưu trữ / nhãn QR nào được tạo'}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Tạo mã mẫu từ hỗn hợp phản ứng, cắn thô, nhóm phân đoạn gộp (F...) hoặc ống Eppendorf tinh chế để in nhãn QR và gắn kết quả HPLC/NMR.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredEntries.map((entry) => {
            const { sample, experiment: smpExp, fractionNumbers, linkedAnalytics } = entry;
            const qrPayload = buildSampleQrPayload(sample, smpExp?.code);
            const stBadge = getAnalysisStatusBadge(sample.analysisStatus);

            return (
              <article
                key={sample.id}
                onClick={() => setSelectedSampleKey({ expId: smpExp.id, sampleId: sample.id })}
                className="bg-white border border-slate-200 hover:border-teal-400 rounded-2xl p-3.5 shadow-2xs hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <QrSvgBox payload={qrPayload} className="w-16 h-16" />

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono tabular-nums text-xs sm:text-sm font-extrabold bg-slate-900 text-white px-2.5 py-0.5 rounded-lg">
                        {sample.sampleCode}
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${stBadge.cls}`}>
                        {stBadge.label}
                      </span>
                    </div>

                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-1">
                      {sample.label}
                    </h4>

                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>
                        PƯ: <strong className="font-mono text-teal-900">{smpExp?.code}</strong>
                      </span>
                      <span>· {getOriginBadge(sample.originType)}</span>
                      {fractionNumbers.length > 0 && (
                        <span className="font-mono text-indigo-800 font-semibold">
                          ({fractionNumbers.map((n) => `F${n}`).join(', ')})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5 text-slate-600">
                    {sample.remainingAmount !== '' && (
                      <span className="font-mono tabular-nums font-bold text-slate-800 flex items-center gap-1">
                        <Scale className="w-3.5 h-3.5 text-teal-700" />
                        Còn: {formatDecimal(sample.remainingAmount)} {sample.amountUnit || 'g'}
                      </span>
                    )}
                    {sample.storageLocation && (
                      <span className="flex items-center gap-1 truncate max-w-[150px]">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                        <span className="truncate">{sample.storageLocation}</span>
                      </span>
                    )}
                    {linkedAnalytics.length > 0 && (
                      <span className="bg-emerald-50 text-emerald-900 border border-emerald-200 px-2 py-0.5 rounded-md font-bold text-[11px]">
                        {linkedAnalytics.length} phổ
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPrintLabelsPreview([entry]);
                    }}
                    className="text-xs font-bold text-teal-800 hover:bg-teal-50 px-2.5 py-1 rounded-lg min-h-[36px] flex items-center gap-1 cursor-pointer"
                    title="In nhãn QR cho mẫu này"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Nhãn QR</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <>
      {mode === 'experiment' ? (
        <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden no-print my-4">
          <div className="bg-slate-900 border-b border-slate-800 text-white p-3.5 sm:p-5 flex items-center justify-between gap-3">
            <div
              onClick={toggleSectionOpen}
              className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 cursor-pointer select-none"
            >
              <div className="p-2 sm:p-2.5 bg-teal-600 rounded-2xl shadow-md text-white flex-shrink-0">
                <QrCode className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm sm:text-lg font-bold text-white leading-snug">
                    6. Sổ Mẫu Lưu Trữ & Nhãn QR Truy Xuất
                  </h2>
                  <span className="text-[11px] sm:text-xs bg-teal-500/20 text-teal-300 border border-teal-400/40 px-2 py-0.5 rounded-full font-mono tabular-nums font-semibold">
                    {(experiment?.samples || []).length} mẫu
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5">
                  Định danh mã mẫu + QR từ cắn thô, nhóm phân đoạn hoặc ống Eppendorf và nối thẳng tới kết quả HPLC/NMR
                </p>
              </div>
            </div>

            <CollapseToggleButton
              isOpen={isSectionOpen}
              onToggle={toggleSectionOpen}
              controlsId="panel-experiment-samples"
              label="Mục 6. Sổ Mẫu Lưu Trữ & Nhãn QR"
              variant="dark"
            />
          </div>
          {isSectionOpen && <div id="panel-experiment-samples">{bodyContent}</div>}
        </div>
      ) : (
        <section className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="bg-slate-900 text-white px-4 py-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-teal-600 rounded-2xl">
                <QrCode className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white">
                  Sổ Mẫu Phòng Lab & Quét Nhãn QR
                </h2>
                <p className="text-xs text-slate-300">
                  Truy xuất hai chiều từ kết quả HPLC/NMR ngược về mẫu gộp, ống phân đoạn F... và phản ứng ban đầu
                </p>
              </div>
            </div>
          </div>
          {bodyContent}
        </section>
      )}

      {/* MODAL A: CREATE NEW SAMPLE */}
      {createModalOpen && (
        <div className="fixed inset-0 z-[115] modal-safe-top pb-safe flex items-center justify-center p-4 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            onClick={() => !busy && setCreateModalOpen(false)}
          />
          <form
            onSubmit={handleCreateSampleSubmit}
            role="dialog"
            aria-modal="true"
            aria-label="Tạo mã mẫu và nhãn QR mới"
            className="relative z-10 bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-teal-100 text-teal-800 rounded-xl">
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Tạo Mã Mẫu & Nhãn QR
                  </h3>
                  <p className="text-xs text-slate-500">
                    Tự động gắn nguồn gốc phản ứng và ống phân đoạn
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="p-2 rounded-xl bg-slate-100 text-slate-700 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <p role="alert" className="bg-rose-50 border border-rose-300 text-rose-900 p-3 rounded-xl text-xs font-semibold">
                {formError}
              </p>
            )}

            {mode === 'global' && (
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Thuộc phản ứng:
                </label>
                <select
                  value={targetExpId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setTargetExpId(nextId);
                    const exp = experiments.find((item) => item.id === nextId);
                    if (exp) {
                      setAmountUnit(exp.units?.mass || 'g');
                      setSelectedGroupId(exp.columnAndYield?.fractionGroups?.[0]?.id || '');
                      setSelectedEppTubeId(exp.columnAndYield?.eppendorfYield?.tubes?.[0]?.id || '');
                      setSelectedCrudeTubeId(exp.workup?.crudeTubes?.[0]?.id || '');
                    }
                  }}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-semibold min-h-[44px]"
                >
                  {experiments.map((exp) => (
                    <option key={exp.id} value={exp.id}>
                      [{exp.code}] {exp.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Nguồn gốc mẫu:
                </label>
                <select
                  value={originType}
                  onChange={(e) => setOriginType(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold min-h-[44px]"
                >
                  {SAMPLE_ORIGIN_TYPES.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Mã chữ trên nhãn (để trống = tự sinh):
                </label>
                <input
                  type="text"
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value)}
                  placeholder="VD: SYN04-GOP1"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-mono uppercase font-bold min-h-[44px]"
                />
              </div>
            </div>

            {/* Source sub-selectors for full lineage! */}
            {originType === 'crude' && (formExperiment?.workup?.crudeTubes?.length || 0) > 0 && (
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Ống cân cắn thô nguồn:
                </label>
                <select
                  value={selectedCrudeTubeId}
                  onChange={(e) => setSelectedCrudeTubeId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                >
                  {formExperiment.workup.crudeTubes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({formatDecimal(t.crudeMass || 0)} {formExperiment.units?.mass || 'g'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(originType === 'fraction_pool' || originType === 'purified') &&
              (formExperiment?.columnAndYield?.fractionGroups?.length || 0) > 0 && (
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">
                    Liên kết Nhóm phân đoạn gộp (để truy ngược ống F...):
                  </label>
                  <select
                    value={selectedGroupId}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                  >
                    <option value="">-- Không chọn / Tự động khớp theo nhãn spc --</option>
                    {formExperiment.columnAndYield.fractionGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.range || (g.fractionNumbers || []).map((n) => `F${n}`).join(', ')}) [{g.tag || 'spc'}]
                      </option>
                    ))}
                  </select>
                </div>
              )}

            {originType === 'purified' &&
              (formExperiment?.columnAndYield?.eppendorfYield?.tubes?.length || 0) > 0 && (
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">
                    Ống Eppendorf sản phẩm:
                  </label>
                  <select
                    value={selectedEppTubeId}
                    onChange={(e) => setSelectedEppTubeId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                  >
                    {formExperiment.columnAndYield.eppendorfYield.tubes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} [{t.tag || 'spc'}] — {formatDecimal(t.productMass || 0)} {formExperiment.units?.mass || 'g'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

            <div>
              <label className="text-xs font-bold text-slate-800 block mb-1">
                Tên mô tả mẫu (để trống = tự điền theo nguồn):
              </label>
              <input
                type="text"
                value={sampleLabel}
                onChange={(e) => setSampleLabel(e.target.value)}
                placeholder="VD: Sản phẩm chính kết tinh trắng F8-F12..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm min-h-[44px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Vị trí lưu mẫu:
                </label>
                <input
                  type="text"
                  value={storageLocation}
                  onChange={(e) => setStorageLocation(e.target.value)}
                  placeholder="VD: Tủ mát 4°C - Hộp A2"
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">
                  Lượng lưu ban đầu (tự lấy nếu từ ống đã cân):
                </label>
                <div className="flex gap-1.5">
                  <DecimalInput
                    type="text"
                    inputMode="decimal"
                    value={initialAmount}
                    onChange={(e) => setInitialAmount(e.target.value)}
                    placeholder="Tự động..."
                    className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-bold min-h-[44px]"
                  />
                  <select
                    value={amountUnit}
                    onChange={(e) => setAmountUnit(e.target.value)}
                    className="w-20 bg-slate-50 border border-slate-300 rounded-xl px-2 py-2 text-xs font-bold min-h-[44px]"
                  >
                    <option value="g">g</option>
                    <option value="mg">mg</option>
                    <option value="mL">mL</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 min-h-[44px] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-extrabold min-h-[44px] cursor-pointer"
              >
                Tạo mẫu & Sinh QR
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL B: SAMPLE INSPECTOR & END-TO-END LINEAGE TRACEABILITY */}
      {activeInspectedEntry && (
        <div className="fixed inset-0 z-[115] modal-safe-top pb-safe flex flex-col sm:items-center sm:justify-center sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            onClick={() => !busy && setSelectedSampleKey(null)}
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Chi tiết mẫu ${activeInspectedEntry.sample.sampleCode}`}
            className="relative z-10 bg-white w-full flex-1 sm:flex-initial sm:max-h-[92dvh] sm:max-w-3xl rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="bg-slate-900 text-white px-4 py-3.5 sm:px-6 flex items-center justify-between gap-3 flex-shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <QrSvgBox
                  payload={buildSampleQrPayload(
                    activeInspectedEntry.sample,
                    activeInspectedEntry.experiment?.code
                  )}
                  className="w-14 h-14"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono tabular-nums font-extrabold text-sm bg-teal-400 text-teal-950 px-2.5 py-0.5 rounded-lg">
                      {activeInspectedEntry.sample.sampleCode}
                    </span>
                    <span className="text-xs text-teal-200 font-semibold">
                      {getOriginBadge(activeInspectedEntry.sample.originType)}
                    </span>
                  </div>
                  <h3 className="font-bold text-sm sm:text-base text-white truncate mt-0.5">
                    {activeInspectedEntry.sample.label}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setPrintLabelsPreview([activeInspectedEntry])}
                  className="bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span className="hidden sm:inline">In nhãn QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSampleKey(null)}
                  className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {activeInspectedEntry.experiment?.demoConflict ? (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-300 text-rose-900 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold"
                >
                  <span>
                    Hồ sơ <strong>{activeInspectedEntry.experiment.code}</strong> đang có bản nháp xung đột đồng bộ. Hãy đối chiếu với bản đám mây trước khi lưu tiếp.
                  </span>
                  {openConflictDialog && (
                    <button
                      type="button"
                      onClick={() => openConflictDialog(activeInspectedEntry.experiment.id)}
                      className="bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold px-3 py-1.5 rounded-xl min-h-[38px] cursor-pointer"
                    >
                      Đối chiếu xung đột
                    </button>
                  )}
                </div>
              ) : activeInspectedEntry.experiment?.demoPending ||
                (sampleSaveNotice?.sampleId === activeInspectedEntry.sample.id && sampleSaveNotice.pending) ? (
                <div
                  role="status"
                  className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl px-4 py-3 text-xs font-semibold"
                >
                  Đã lưu mẫu trên máy · Chờ đồng bộ đám mây (nhãn đã có mã mẫu để in và tra cứu trên thiết bị này).
                </div>
              ) : sampleSaveNotice?.sampleId === activeInspectedEntry.sample.id ? (
                <div
                  role="status"
                  className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl px-4 py-3 text-xs font-semibold"
                >
                  {sampleSaveNotice.message}
                </div>
              ) : null}

              {/* 1. END-TO-END LINEAGE TREE (Phản ứng -> Phân đoạn -> Mẫu gộp -> Ống cân -> Phổ) */}
              <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-4 space-y-3 text-teal-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                    <Layers className="w-4 h-4 text-teal-700" />
                    <span>Truy xuất nguồn gốc mẫu từ đầu đến cuối (Lineage)</span>
                  </h4>
                  {onNavigateToExperiment && (
                    <button
                      type="button"
                      onClick={() => {
                        const expId = activeInspectedEntry.experiment.id;
                        setSelectedSampleKey(null);
                        onNavigateToExperiment(expId);
                      }}
                      className="text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 min-h-[38px] cursor-pointer"
                    >
                      <span>Mở hồ sơ phản ứng {activeInspectedEntry.experiment.code}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="bg-white p-3 rounded-xl border border-teal-200">
                    <span className="text-[11px] font-bold text-teal-800 block">1. Phản ứng ban đầu:</span>
                    <strong className="font-mono text-slate-900">
                      {activeInspectedEntry.experiment.code}
                    </strong>{' '}
                    — <span className="text-slate-800">{activeInspectedEntry.experiment.title}</span>
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      Ngày: {activeInspectedEntry.experiment.date} · ĐK:{' '}
                      {activeInspectedEntry.experiment.reactionTimer?.temperature || '—'}
                    </span>
                  </div>

                  {activeInspectedEntry.fractionNumbers.length > 0 && (
                    <div className="bg-white p-3 rounded-xl border border-teal-200">
                      <span className="text-[11px] font-bold text-teal-800 block">
                        2. Các ống phân đoạn cột gốc ({activeInspectedEntry.fractionNumbers.length} ống):
                      </span>
                      <strong className="font-mono text-indigo-900">
                        {activeInspectedEntry.fractionNumbers.map((n) => `F${n}`).join(', ')}
                      </strong>
                      {activeInspectedEntry.relatedFractionTlcPlates.length > 0 && (
                        <span className="block text-[11px] text-slate-600 mt-0.5">
                          TLC phân đoạn:{' '}
                          {activeInspectedEntry.relatedFractionTlcPlates
                            .map((p, i) => p.name || `Bản #${i + 1} (${p.spottedFractions})`)
                            .join('; ')}
                        </span>
                      )}
                    </div>
                  )}

                  {activeInspectedEntry.pooledGroup && (
                    <div className="bg-white p-3 rounded-xl border border-teal-200">
                      <span className="text-[11px] font-bold text-teal-800 block">3. Nhóm mẫu gộp:</span>
                      <strong className="text-slate-900">{activeInspectedEntry.pooledGroup.name}</strong>{' '}
                      <span className="font-mono text-xs text-teal-800">
                        [{activeInspectedEntry.pooledGroup.tag || 'spc'}]
                      </span>
                      {activeInspectedEntry.pooledGroup.tlc?.eluent && (
                        <span className="block text-[11px] text-slate-600 mt-0.5">
                          TLC mẫu gộp: {activeInspectedEntry.pooledGroup.tlc.eluent}
                        </span>
                      )}
                    </div>
                  )}

                  {(activeInspectedEntry.eppendorfTube || activeInspectedEntry.crudeTube) && (
                    <div className="bg-white p-3 rounded-xl border border-teal-200">
                      <span className="text-[11px] font-bold text-teal-800 block">4. Ống cân trừ bì:</span>
                      {activeInspectedEntry.eppendorfTube ? (
                        <span className="text-slate-900">
                          <strong>{activeInspectedEntry.eppendorfTube.label}</strong> ({activeInspectedEntry.eppendorfTube.tag || 'spc'}) ·{' '}
                          <strong className="font-mono">
                            {formatDecimal(activeInspectedEntry.eppendorfTube.productMass)} {activeInspectedEntry.experiment.units?.mass || 'g'}
                          </strong>
                        </span>
                      ) : (
                        <span className="text-slate-900">
                          Cắn thô <strong>{activeInspectedEntry.crudeTube.label}</strong> ·{' '}
                          <strong className="font-mono">
                            {formatDecimal(activeInspectedEntry.crudeTube.crudeMass)} {activeInspectedEntry.experiment.units?.mass || 'g'}
                          </strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 2. STORAGE, REMAINING AMOUNT & ANALYSIS STATUS */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Trạng thái phân tích:
                  </label>
                  <select
                    value={activeInspectedEntry.sample.analysisStatus || 'pending'}
                    onChange={(e) =>
                      updateExperimentSample(
                        activeInspectedEntry.experiment.id,
                        activeInspectedEntry.sample.id,
                        { analysisStatus: e.target.value }
                      )
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold min-h-[44px]"
                  >
                    {SAMPLE_ANALYSIS_STATUSES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Vị trí lưu trữ lọ mẫu:
                  </label>
                  <input
                    type="text"
                    value={activeInspectedEntry.sample.storageLocation || ''}
                    onChange={(e) =>
                      updateExperimentSample(
                        activeInspectedEntry.experiment.id,
                        activeInspectedEntry.sample.id,
                        { storageLocation: e.target.value }
                      )
                    }
                    placeholder="VD: Tủ lạnh ngăn 2 - Hộp B"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Lượng còn lại ({activeInspectedEntry.sample.amountUnit || 'g'}):
                  </label>
                  <DecimalInput
                    type="text"
                    inputMode="decimal"
                    value={activeInspectedEntry.sample.remainingAmount ?? ''}
                    onChange={(e) =>
                      updateExperimentSample(
                        activeInspectedEntry.experiment.id,
                        activeInspectedEntry.sample.id,
                        { remainingAmount: e.target.value }
                      )
                    }
                    placeholder="0,01500"
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono tabular-nums font-bold min-h-[44px]"
                  />
                </div>
              </div>

              {/* 3. ATTACH SAMPLE TLC CHECK */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                  Gắn TLC kiểm tra trực tiếp cho mẫu {activeInspectedEntry.sample.sampleCode}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <input
                    type="text"
                    value={tlcEluent}
                    onChange={(e) => setTlcEluent(e.target.value)}
                    placeholder="Hệ dung môi (bắt buộc để so sánh Rf)"
                    className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                  />
                  <DecimalInput
                    type="text"
                    inputMode="decimal"
                    value={tlcRf}
                    onChange={(e) => setTlcRf(e.target.value)}
                    placeholder="Rf (0 - 1, VD: 0,45)"
                    className="bg-white border border-slate-300 rounded-xl px-3 py-2 font-mono min-h-[42px]"
                  />
                  <input
                    type="text"
                    value={tlcNotes}
                    onChange={(e) => setTlcNotes(e.target.value)}
                    placeholder="Nhận xét vết TLC..."
                    className="bg-white border border-slate-300 rounded-xl px-3 py-2 min-h-[42px]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveSampleTlc}
                    disabled={busy}
                    className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3.5 py-2 rounded-xl min-h-[40px] cursor-pointer"
                  >
                    Lưu thông số TLC mẫu
                  </button>
                  <label className="bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold px-3.5 py-2 rounded-xl min-h-[40px] inline-flex items-center gap-1.5 cursor-pointer">
                    <Camera className="w-3.5 h-3.5 text-teal-700" />
                    <span>Đính kèm ảnh TLC</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUploadSampleTlcImage}
                      className="sr-only"
                    />
                  </label>
                </div>
                {activeInspectedEntry.sample.attachedTlc?.imageUrl && (
                  <img
                    src={activeInspectedEntry.sample.attachedTlc.imageUrl}
                    alt="TLC mẫu"
                    className="max-h-40 rounded-xl border border-slate-200 object-contain bg-slate-900"
                  />
                )}
              </div>

              {/* 4. LINKED HPLC / NMR / MS RESULTS */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-indigo-700" />
                  <span>Kết quả HPLC / NMR / MS của mẫu ({activeInspectedEntry.linkedAnalytics.length})</span>
                </h4>

                {activeInspectedEntry.linkedAnalytics.length > 0 && (
                  <div className="space-y-2">
                    {activeInspectedEntry.linkedAnalytics.map((rec) => (
                      <div key={rec.id} className="bg-white border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <strong className="text-indigo-900 font-mono">
                            {rec.kind} · {rec.sampleId}
                          </strong>
                          <span className="text-slate-500">{rec.method}</span>
                        </div>
                        {rec.found && <p className="font-semibold text-slate-800">Kết quả: {rec.found}</p>}
                        {rec.notes && <p className="text-slate-600">{rec.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAttachAnalyticsSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                  <select
                    value={anaKind}
                    onChange={(e) => setAnaKind(e.target.value)}
                    className="sm:col-span-3 bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-bold min-h-[42px]"
                  >
                    {['HPLC', 'NMR', 'LC-MS', 'HRMS', 'Melting point'].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={anaMethod}
                    onChange={(e) => setAnaMethod(e.target.value)}
                    placeholder="Phương pháp (VD: C18 254nm)"
                    className="sm:col-span-3 bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-xs min-h-[42px]"
                  />
                  <input
                    type="text"
                    value={anaFound}
                    onChange={(e) => setAnaFound(e.target.value)}
                    placeholder={anaKind === 'HPLC' ? 'Mô tả tự do (VD: Rt 5,20 min; area 98,60%)' : 'Kết quả đo được...'}
                    className="sm:col-span-4 bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold min-h-[42px]"
                  />
                  <button
                    type="submit"
                    disabled={busy || (!anaFound.trim() && !anaMethod.trim() && !(anaKind === 'HPLC' && syncHplcArea))}
                    className="sm:col-span-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl px-3 py-2 min-h-[42px] cursor-pointer"
                  >
                    + Gắn phổ
                  </button>
                  {anaKind === 'HPLC' && (
                    <div className="sm:col-span-12 space-y-2 pt-1">
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer font-semibold">
                        <input
                          type="checkbox"
                          checked={syncHplcArea}
                          onChange={(e) => setSyncHplcArea(e.target.checked)}
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <span>Đồng thời cập nhật HPLC area% vào mục độ tinh khiết HPLC của phản ứng (tách riêng khỏi Assay %)</span>
                      </label>
                      {syncHplcArea && (
                        <label className="flex flex-wrap items-center gap-2.5 text-xs font-bold text-indigo-950 bg-indigo-50 border border-indigo-200 rounded-xl p-2.5">
                          <span>HPLC area (%):</span>
                          <DecimalInput
                            value={hplcArea}
                            onChange={(e) => setHplcArea(e.target.value)}
                            placeholder="0 – 100 (VD: 98,60)"
                            className="w-44 bg-white border border-indigo-300 rounded-lg px-2.5 py-1.5 font-mono tabular-nums text-xs font-bold text-slate-900 min-h-[38px]"
                          />
                        </label>
                      )}
                    </div>
                  )}
                  {analyticsFeedback && (
                    <div
                      role={analyticsFeedback.error ? 'alert' : 'status'}
                      className={`sm:col-span-12 rounded-xl px-3 py-2.5 text-xs font-semibold border flex flex-wrap items-center justify-between gap-2 ${
                        analyticsFeedback.error
                          ? 'bg-rose-50 border-rose-300 text-rose-900'
                          : analyticsFeedback.pending
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      }`}
                    >
                      <span>{analyticsFeedback.message}</span>
                      {analyticsFeedback.error && activeInspectedEntry.experiment?.demoConflict && openConflictDialog && (
                        <button
                          type="button"
                          onClick={() => openConflictDialog(activeInspectedEntry.experiment.id)}
                          className="bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold px-2.5 py-1 rounded-lg min-h-[34px] cursor-pointer"
                        >
                          Đối chiếu xung đột
                        </button>
                      )}
                    </div>
                  )}
                </form>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm(`Xóa mã mẫu ${activeInspectedEntry.sample.sampleCode}?`)) {
                      const { experiment: ex, sample: sm } = activeInspectedEntry;
                      setSelectedSampleKey(null);
                      await deleteExperimentSample(ex.id, sm.id);
                    }
                  }}
                  className="text-xs font-bold text-rose-700 hover:bg-rose-50 px-3 py-2 rounded-xl inline-flex items-center gap-1.5 min-h-[42px] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Xóa mẫu này</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedSampleKey(null)}
                  className="bg-slate-900 text-white text-xs font-bold px-5 py-2.5 rounded-xl min-h-[44px] cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* MODAL C: QR CAMERA SCANNER + TEXT FALLBACK */}
      {scannerOpen && (
        <div className="fixed inset-0 z-[120] modal-safe-top pb-safe flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm"
            onClick={() => setScannerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Quét nhãn QR mẫu"
            className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                <Camera className="w-5 h-5 text-teal-700" />
                <span>Quét Nhãn QR Lọ Mẫu</span>
              </h3>
              <button
                type="button"
                onClick={() => setScannerOpen(false)}
                className="p-2 rounded-xl bg-slate-100 text-slate-700 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-950 rounded-2xl aspect-square max-h-64 w-full mx-auto overflow-hidden flex items-center justify-center">
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
            </div>

            {scannerError && (
              <p className="text-xs bg-amber-50 border border-amber-300 text-amber-950 p-3 rounded-xl font-medium">
                {scannerError}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <label className="w-full bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer min-h-[44px]">
                <Camera className="w-4 h-4" />
                <span>Chụp / Chọn ảnh nhãn QR để giải mã</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleDecodeQrFromPhoto}
                  className="sr-only"
                />
              </label>

              <input
                type="text"
                placeholder="Hoặc gõ trực tiếp mã chữ in trên nhãn (VD: SYN04-GOP1) rồi Enter..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                    e.preventDefault();
                    handleQrDecoded(e.currentTarget.value);
                  }
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-mono uppercase font-bold min-h-[44px]"
              />
            </div>
          </div>
        </div>
      )}

      {/* PORTAL D: PRINTABLE VIAL / EPPENDORF QR + TEXT CODE LABEL SHEET */}
      {printLabelsPreview &&
        typeof document !== 'undefined' &&
        createPortal(
          <article
            aria-label="Trang in nhãn QR mẫu thí nghiệm"
            className="experiment-report report-preview"
          >
            <div className="report-preview-controls no-print">
              <span>Xem trước trang in nhãn QR + Mã chữ ({printLabelsPreview.length} nhãn) · Esc để đóng</span>
              <button type="button" onClick={() => window.print()}>
                In nhãn / Lưu PDF
              </button>
              <button type="button" onClick={() => setPrintLabelsPreview(null)}>
                Đóng
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '4mm'
              }}
            >
              {printLabelsPreview.map(({ sample, experiment: smpExp, fractionNumbers }) => {
                const payload = buildSampleQrPayload(sample, smpExp?.code);
                const svg = renderQrCodeSvg(payload, { margin: 2 });
                const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
                return (
                  <div
                    key={sample.id}
                    style={{
                      border: '1.5px solid #0f172a',
                      borderRadius: '6px',
                      padding: '3mm',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3mm',
                      breakInside: 'avoid',
                      background: '#ffffff'
                    }}
                  >
                    <img
                      src={src}
                      alt={sample.sampleCode}
                      style={{ width: '22mm', height: '22mm', flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0, fontSize: '9pt', lineHeight: 1.3 }}>
                      <div
                        style={{
                          fontFamily: 'monospace',
                          fontWeight: 900,
                          fontSize: '11pt',
                          letterSpacing: '0.3px'
                        }}
                      >
                        {sample.sampleCode}
                      </div>
                      <div style={{ fontWeight: 700 }}>{sample.label}</div>
                      <div>
                        PƯ: <strong>{smpExp?.code}</strong> · {smpExp?.date}
                      </div>
                      {fractionNumbers.length > 0 && (
                        <div>Ống: {fractionNumbers.map((n) => `F${n}`).join(', ')}</div>
                      )}
                      <div>
                        {sample.remainingAmount
                          ? `KL: ${formatDecimal(sample.remainingAmount)} ${sample.amountUnit || 'g'}`
                          : ''}
                        {sample.storageLocation ? ` · ${sample.storageLocation}` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </article>,
          document.body
        )}
    </>
  );
}
